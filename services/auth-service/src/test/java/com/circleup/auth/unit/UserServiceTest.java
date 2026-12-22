package com.circleup.auth.unit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.circleup.auth.dto.ChangePasswordRequest;
import com.circleup.auth.dto.PagedResponse;
import com.circleup.auth.dto.PublicUserProfileDto;
import com.circleup.auth.dto.UpdateProfileRequest;
import com.circleup.auth.dto.UpdateUserRoleRequest;
import com.circleup.auth.dto.UpdateUserStatusRequest;
import com.circleup.auth.dto.UserSummaryDto;
import com.circleup.auth.entity.AuthAuditLogEntity;
import com.circleup.auth.entity.UserEntity;
import com.circleup.auth.entity.UserRole;
import com.circleup.auth.entity.UserStatus;
import com.circleup.auth.exception.AuthConflictException;
import com.circleup.auth.exception.AuthUnauthorizedException;
import com.circleup.auth.repository.AuthAuditLogRepository;
import com.circleup.auth.repository.RefreshTokenRepository;
import com.circleup.auth.repository.UserRepository;
import com.circleup.auth.service.AuthRedisSecurityStore;
import com.circleup.auth.service.AuthUserLookupService;
import com.circleup.auth.service.UserProfileCache;
import com.circleup.auth.service.UserService;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.data.domain.PageImpl;
import org.springframework.data.domain.Pageable;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.jwt.JwtDecoder;

class UserServiceTest {

    private static final Instant FIXED_NOW = Instant.parse("2026-12-22T09:00:00Z");

    private UserRepository userRepository;
    private RefreshTokenRepository refreshTokenRepository;
    private AuthAuditLogRepository auditLogRepository;
    private UserProfileCache userProfileCache;
    private AuthRedisSecurityStore redisSecurityStore;
    private PasswordEncoder passwordEncoder;
    private JwtDecoder jwtDecoder;
    private UserService userService;

    @BeforeEach
    void setUp() {
        userRepository = mock(UserRepository.class);
        refreshTokenRepository = mock(RefreshTokenRepository.class);
        auditLogRepository = mock(AuthAuditLogRepository.class);
        userProfileCache = mock(UserProfileCache.class);
        redisSecurityStore = mock(AuthRedisSecurityStore.class);
        passwordEncoder = new BCryptPasswordEncoder();
        jwtDecoder = mock(JwtDecoder.class);
        Clock fixedClock = Clock.fixed(FIXED_NOW, ZoneOffset.UTC);
        AuthUserLookupService lookupService = new AuthUserLookupService(userRepository, fixedClock);

        userService = new UserService(
                userRepository,
                refreshTokenRepository,
                auditLogRepository,
                lookupService,
                userProfileCache,
                redisSecurityStore,
                passwordEncoder,
                jwtDecoder,
                fixedClock
        );
    }

    @Test
    void getMyProfileUsesCacheOnHitAndPopulatesOnMiss() {
        UUID userId = UUID.fromString("11111111-1111-4111-8111-111111111111");
        UserEntity entity = buildUser(userId, "Alice", "alice@example.com", "+919876543210", "Password1");
        UserSummaryDto expected = UserSummaryDto.from(entity);

        when(userProfileCache.get(userId)).thenReturn(Optional.of(expected));
        assertThat(userService.getMyProfile(userId)).isEqualTo(expected);
        verify(userRepository, never()).findForCacheFill(any());

        when(userProfileCache.get(userId)).thenReturn(Optional.empty());
        when(userRepository.findForCacheFill(userId)).thenReturn(Optional.of(entity));
        assertThat(userService.getMyProfile(userId)).isEqualTo(expected);
        verify(userProfileCache).put(expected);
    }

    @Test
    void updateMyProfileUpdatesEditableFieldsChecksConflictsAndEvictsCache() {
        UUID userId = UUID.fromString("11111111-1111-4111-8111-111111111111");
        UserEntity entity = buildUser(userId, "Alice", "alice@example.com", "+919876543210", "Password1");
        when(userRepository.findByIdForUpdate(userId)).thenReturn(Optional.of(entity));
        when(userRepository.saveAndFlush(any(UserEntity.class))).thenAnswer(inv -> inv.getArgument(0));

        UserSummaryDto updated = userService.updateMyProfile(
                userId,
                new UpdateProfileRequest("  Alice Updated ", "  ALICE.NEW@example.com ", " +919800000009 ",
                        " https://cdn.example.com/new.png ")
        );

        assertThat(entity.getDateOfBirth()).isEqualTo(LocalDate.of(2000, 1, 1));
        assertThat(updated.name()).isEqualTo("Alice Updated");
        assertThat(updated.email()).isEqualTo("alice.new@example.com");
        assertThat(updated.phone()).isEqualTo("+919800000009");
        assertThat(updated.avatarUrl()).isEqualTo("https://cdn.example.com/new.png");
        assertThat(updated.role()).isEqualTo(UserRole.USER);
        assertThat(updated.status()).isEqualTo(UserStatus.ACTIVE);
        assertThat(updated.region()).isEqualTo("in-south");
        assertThat(updated.orgId()).isEqualTo("org-1");
        verify(userProfileCache).evictAfterCommit(userId);

        when(userRepository.existsByEmailIgnoreCaseAndIdNot("taken@example.com", userId)).thenReturn(true);
        assertThatThrownBy(() -> userService.updateMyProfile(
                userId,
                new UpdateProfileRequest("Alice", "taken@example.com", "+919800000009", null)))
                .isInstanceOf(AuthConflictException.class);
    }

    @Test
    void changePasswordVerifiesCurrentHashesWithBcryptRevokesSessionsAndBlacklistsToken() {
        UUID userId = UUID.fromString("11111111-1111-4111-8111-111111111111");
        UserEntity entity = buildUser(userId, "Alice", "alice@example.com", "+919876543210", "OldPass1");
        when(userRepository.findByIdForUpdate(userId)).thenReturn(Optional.of(entity));
        when(userRepository.saveAndFlush(any(UserEntity.class))).thenAnswer(inv -> inv.getArgument(0));

        assertThatThrownBy(() -> userService.changePassword(
                userId, null, new ChangePasswordRequest("WrongPass1", "NewPass2")))
                .isInstanceOf(AuthUnauthorizedException.class);

        assertThatThrownBy(() -> userService.changePassword(
                userId, null, new ChangePasswordRequest("OldPass1", "OldPass1")))
                .isInstanceOf(IllegalArgumentException.class);

        Jwt jwt = mock(Jwt.class);
        when(jwt.getSubject()).thenReturn(userId.toString());
        when(jwt.getId()).thenReturn("jti-current");
        when(jwt.getExpiresAt()).thenReturn(FIXED_NOW.plusSeconds(600));
        when(jwtDecoder.decode("raw-jwt")).thenReturn(jwt);

        userService.changePassword(userId, "Bearer raw-jwt", new ChangePasswordRequest("OldPass1", "NewPass2"));

        assertThat(passwordEncoder.matches("NewPass2", entity.getPasswordHash())).isTrue();
        assertThat(passwordEncoder.matches("OldPass1", entity.getPasswordHash())).isFalse();
        assertThat(entity.getTokensValidAfter()).isEqualTo(FIXED_NOW);
        verify(refreshTokenRepository).revokeAllActiveByUserId(userId, FIXED_NOW);
        verify(redisSecurityStore).blacklistAccessToken("jti-current", FIXED_NOW.plusSeconds(600), FIXED_NOW);
        verify(userProfileCache).evictAfterCommit(userId);
    }

    @Test
    void searchUserValidatesSingleIdentifierAndReturnsMinimalPublicProfile() {
        UUID userId = UUID.fromString("22222222-2222-4222-8222-222222222222");
        UserEntity entity = buildUser(userId, "Bob", "bob@example.com", "+919876543211", "Password1");
        when(userRepository.findByEmailIgnoreCase("bob@example.com")).thenReturn(Optional.of(entity));

        PublicUserProfileDto found = userService.searchUser("BOB@example.com", null);
        assertThat(found.id()).isEqualTo(userId);
        assertThat(found.name()).isEqualTo("Bob");
        assertThat(found.toString()).doesNotContain("bob@example.com").doesNotContain("+919876543211");

        assertThatThrownBy(() -> userService.searchUser(null, null))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> userService.searchUser("bob@example.com", "+919876543211"))
                .isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    void listUsersValidatesPagingAndReturnsStandardContract() {
        UUID userId = UUID.fromString("33333333-3333-4333-8333-333333333333");
        UserEntity entity = buildUser(userId, "Charlie", "charlie@example.com", "+919876543212", "Password1");
        when(userRepository.searchUsers(eq("char"), any(Pageable.class)))
                .thenReturn(new PageImpl<>(List.of(entity)));

        PagedResponse<UserSummaryDto> page = userService.listUsers(" char ", 0, 20);
        assertThat(page.items()).hasSize(1);
        assertThat(page.page()).isZero();
        assertThat(page.total()).isEqualTo(1L);

        assertThatThrownBy(() -> userService.listUsers(null, -1, 20))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> userService.listUsers(null, 0, 101))
                .isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    void adminBlockAndRoleChangeRevokeTokensAuditAndEvictCache() {
        UUID adminId = UUID.fromString("99999999-9999-4999-8999-999999999999");
        UUID targetId = UUID.fromString("44444444-4444-4444-8444-444444444444");
        UserEntity target = buildUser(targetId, "Target", "target@example.com", "+919876543213", "Password1");
        when(userRepository.findByIdForUpdate(targetId)).thenReturn(Optional.of(target));
        when(userRepository.saveAndFlush(any(UserEntity.class))).thenAnswer(inv -> inv.getArgument(0));

        UserEntity actor = buildUser(adminId, "Actor", "a@example.com", "+919876543214", "Password1");
        when(userRepository.findById(adminId)).thenReturn(Optional.of(actor));
        assertThatThrownBy(() -> userService.updateUserRole(
                adminId, adminId.toString(), new UpdateUserRoleRequest(UserRole.ADMIN)))
                .isInstanceOf(org.springframework.security.access.AccessDeniedException.class);
        actor.setRole(UserRole.ADMIN);
        UserSummaryDto blocked = userService.updateUserStatus(
                adminId, targetId.toString(), new UpdateUserStatusRequest(UserStatus.BLOCKED));
        assertThat(blocked.status()).isEqualTo(UserStatus.BLOCKED);
        assertThat(target.getTokensValidAfter()).isEqualTo(FIXED_NOW);
        verify(refreshTokenRepository).revokeAllActiveByUserId(targetId, FIXED_NOW);
        verify(userProfileCache).evictAfterCommit(targetId);

        UserSummaryDto promoted = userService.updateUserRole(
                adminId, targetId.toString(), new UpdateUserRoleRequest(UserRole.ADMIN));
        assertThat(target.getTokensValidAfter()).isAfter(FIXED_NOW);
        assertThat(promoted.role()).isEqualTo(UserRole.ADMIN);

        ArgumentCaptor<AuthAuditLogEntity> auditCaptor = ArgumentCaptor.forClass(AuthAuditLogEntity.class);
        verify(auditLogRepository, org.mockito.Mockito.times(2)).saveAndFlush(auditCaptor.capture());
        assertThat(auditCaptor.getAllValues().get(0).getAction()).isEqualTo(UserService.ACTION_USER_STATUS_UPDATED);
        assertThat(auditCaptor.getAllValues().get(0).getNewValue()).contains("BLOCKED");
        assertThat(auditCaptor.getAllValues().get(1).getAction()).isEqualTo(UserService.ACTION_USER_ROLE_UPDATED);
        assertThat(auditCaptor.getAllValues().get(1).getNewValue()).contains("ADMIN");
    }

    @Test
    void rejectsMalformedUuidAndOversizedBcryptInput() {
        assertThatThrownBy(() -> userService.getPublicProfile("000000000-000-0000-0000-000000000000"))
                .isInstanceOf(IllegalArgumentException.class);
        UUID id = UUID.randomUUID();
        when(userRepository.findByIdForUpdate(id)).thenReturn(Optional.of(new UserEntity()));
        assertThatThrownBy(() -> userService.changePassword(id, null,
                new ChangePasswordRequest("OldPass1", "a".repeat(72) + "1")))
                .isInstanceOf(IllegalArgumentException.class);
    }

    private UserEntity buildUser(UUID id, String name, String email, String phone, String rawPassword) {
        UserEntity entity = new UserEntity();
        entity.setId(id);
        entity.setName(name);
        entity.setEmail(email);
        entity.setPhone(phone);
        entity.setPasswordHash(passwordEncoder.encode(rawPassword));
        entity.setDateOfBirth(LocalDate.of(2000, 1, 1));
        entity.setRegion("in-south");
        entity.setOrgId("org-1");
        entity.setRole(UserRole.USER);
        entity.setStatus(UserStatus.ACTIVE);
        entity.setCreatedAt(FIXED_NOW);
        entity.setUpdatedAt(FIXED_NOW);
        return entity;
    }
}
