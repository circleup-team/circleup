package com.circleup.auth.unit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.anyIterable;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import com.circleup.auth.entity.UserEntity;
import com.circleup.auth.entity.UserRole;
import com.circleup.auth.entity.UserStatus;
import com.circleup.auth.exception.AuthNotFoundException;
import com.circleup.auth.repository.UserRepository;
import com.circleup.auth.service.AuthUserLookupService;
import com.circleup.auth.service.AuthUserLookupService.BulkUserLookupResult;
import com.circleup.auth.service.AuthUserLookupService.UserAgeResult;
import com.circleup.proto.auth.v1.FindByEmailOrPhoneRequest;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

class AuthUserLookupServiceTest {

    private static final Clock FIXED_UTC_CLOCK =
            Clock.fixed(Instant.parse("2026-06-15T00:15:00Z"), ZoneOffset.UTC);

    private UserRepository userRepository;
    private AuthUserLookupService lookupService;

    @BeforeEach
    void setUp() {
        userRepository = mock(UserRepository.class);
        lookupService = new AuthUserLookupService(userRepository, FIXED_UTC_CLOCK);
    }

    @Test
    void getUserReturnsUserAndRejectsMalformedOrMissingUser() {
        UUID id = UUID.fromString("11111111-1111-4111-8111-111111111111");
        UserEntity user = buildUser(id, "Alice", LocalDate.of(2000, 6, 15), UserStatus.ACTIVE);
        when(userRepository.findById(id)).thenReturn(Optional.of(user));

        assertThat(lookupService.getUser("  " + id + "  ")).isSameAs(user);

        UUID missing = UUID.fromString("22222222-2222-4222-8222-222222222222");
        when(userRepository.findById(missing)).thenReturn(Optional.empty());
        assertThatThrownBy(() -> lookupService.getUser(missing.toString()))
                .isInstanceOf(AuthNotFoundException.class);

        assertThatThrownBy(() -> lookupService.getUser("not-a-uuid"))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> lookupService.getUser("1-2-3-4-5"))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> lookupService.getUser("  "))
                .isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    void getUsersByIdsExecutesSingleBulkQueryHandlesEmptyDuplicatesAndMissingIds() {
        BulkUserLookupResult empty = lookupService.getUsersByIds(List.of());
        assertThat(empty.users()).isEmpty();
        assertThat(empty.missingUserIds()).isEmpty();
        verifyNoInteractions(userRepository);

        UUID id1 = UUID.fromString("11111111-1111-4111-8111-111111111111");
        UUID idMissing = UUID.fromString("22222222-2222-4222-8222-222222222222");
        UUID id2 = UUID.fromString("33333333-3333-4333-8333-333333333333");

        UserEntity u1 = buildUser(id1, "User 1", LocalDate.of(2001, 1, 1), UserStatus.ACTIVE);
        UserEntity u2 = buildUser(id2, "User 2", LocalDate.of(1999, 1, 1), UserStatus.BLOCKED);
        when(userRepository.findAllById(anyIterable())).thenReturn(List.of(u2, u1));

        BulkUserLookupResult result = lookupService.getUsersByIds(
                List.of(id1.toString(), idMissing.toString(), id1.toString(), id2.toString(), idMissing.toString())
        );

        verify(userRepository, times(1)).findAllById(anyIterable());
        assertThat(result.users()).containsExactly(u1, u2);
        assertThat(result.missingUserIds()).containsExactly(idMissing.toString());

        assertThatThrownBy(() -> lookupService.getUsersByIds(List.of(id1.toString(), "bad-uuid")))
                .isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    void getUserAgeHandlesBirthdayTodayTomorrowYesterdayAndLeapYears() {
        UUID id = UUID.fromString("44444444-4444-4444-8444-444444444444");

        // Birthday today (2026-06-15): 2000-06-15 -> 26
        when(userRepository.findById(id)).thenReturn(Optional.of(
                buildUser(id, "Today", LocalDate.of(2000, 6, 15), UserStatus.ACTIVE)));
        UserAgeResult todayResult = lookupService.getUserAge(id.toString());
        assertThat(todayResult.ageYears()).isEqualTo(26);
        assertThat(todayResult.status()).isEqualTo(UserStatus.ACTIVE);

        // Birthday tomorrow (2026-06-16): 2000-06-16 -> still 25
        when(userRepository.findById(id)).thenReturn(Optional.of(
                buildUser(id, "Tomorrow", LocalDate.of(2000, 6, 16), UserStatus.BLOCKED)));
        UserAgeResult tomorrowResult = lookupService.getUserAge(id.toString());
        assertThat(tomorrowResult.ageYears()).isEqualTo(25);
        assertThat(tomorrowResult.status()).isEqualTo(UserStatus.BLOCKED);

        // Birthday yesterday (2026-06-14): 2000-06-14 -> 26
        when(userRepository.findById(id)).thenReturn(Optional.of(
                buildUser(id, "Yesterday", LocalDate.of(2000, 6, 14), UserStatus.ACTIVE)));
        assertThat(lookupService.getUserAge(id.toString()).ageYears()).isEqualTo(26);

        // Leap-year DOB 2004-02-29 evaluated on non-leap 2026-02-28 (21), 2026-03-01 (22), leap 2024-02-29 (20)
        AuthUserLookupService beforeMarchFirst = new AuthUserLookupService(
                userRepository, Clock.fixed(Instant.parse("2026-02-28T23:59:59Z"), ZoneOffset.UTC));
        AuthUserLookupService onMarchFirst = new AuthUserLookupService(
                userRepository, Clock.fixed(Instant.parse("2026-03-01T00:00:00Z"), ZoneOffset.UTC));
        AuthUserLookupService onLeapDay = new AuthUserLookupService(
                userRepository, Clock.fixed(Instant.parse("2024-02-29T12:00:00Z"), ZoneOffset.UTC));

        when(userRepository.findById(id)).thenReturn(Optional.of(
                buildUser(id, "Leap", LocalDate.of(2004, 2, 29), UserStatus.ACTIVE)));
        assertThat(beforeMarchFirst.getUserAge(id.toString()).ageYears()).isEqualTo(21);
        assertThat(onMarchFirst.getUserAge(id.toString()).ageYears()).isEqualTo(22);
        assertThat(onLeapDay.getUserAge(id.toString()).ageYears()).isEqualTo(20);
    }

    @Test
    void findByEmailOrPhoneNormalizesAndValidatesIdentifiers() {
        UUID id = UUID.fromString("55555555-5555-4555-8555-555555555555");
        UserEntity user = buildUser(id, "Invite Target", LocalDate.of(1998, 4, 1), UserStatus.ACTIVE);
        when(userRepository.findByEmailIgnoreCase("alice@example.com")).thenReturn(Optional.of(user));
        when(userRepository.findByPhone("+919876543210")).thenReturn(Optional.of(user));

        assertThat(lookupService.findByEmailOrPhone(
                FindByEmailOrPhoneRequest.newBuilder().setEmail("  Alice@Example.COM  ").build()))
                .isSameAs(user);

        assertThat(lookupService.findByEmailOrPhone(
                FindByEmailOrPhoneRequest.newBuilder().setPhone("  +919876543210 ").build()))
                .isSameAs(user);

        when(userRepository.findByEmailIgnoreCase("nobody@example.com")).thenReturn(Optional.empty());
        assertThatThrownBy(() -> lookupService.findByEmailOrPhone(
                FindByEmailOrPhoneRequest.newBuilder().setEmail("nobody@example.com").build()))
                .isInstanceOf(AuthNotFoundException.class);

        assertThatThrownBy(() -> lookupService.findByEmailOrPhone(FindByEmailOrPhoneRequest.getDefaultInstance()))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> lookupService.findByEmailOrPhone(
                FindByEmailOrPhoneRequest.newBuilder().setEmail("not-an-email").build()))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> lookupService.findByEmailOrPhone(
                FindByEmailOrPhoneRequest.newBuilder().setPhone("bad-phone").build()))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> lookupService.findByEmailOrPhone(
                FindByEmailOrPhoneRequest.newBuilder().setPhone("0     ").build()))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> lookupService.findByEmailOrPhone(
                FindByEmailOrPhoneRequest.newBuilder().setPhone("1()()()()").build()))
                .isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    void requiresCanonicalGroupsBeforeAnyLookupAndKeepsCaseAndTrimming() {
        assertThatThrownBy(() -> lookupService.getUser(null)).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> lookupService.getUserAge(" ")).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> lookupService.getUsersByIds(java.util.List.of(
                UUID.randomUUID().toString(), "000000000-000-0000-0000-000000000000")))
                .isInstanceOf(IllegalArgumentException.class);
        verifyNoInteractions(userRepository);

        UUID id = UUID.fromString("abcdefab-1234-4567-89ab-abcdefabcdef");
        UserEntity entity = buildUser(id, "Member", LocalDate.of(2000, 1, 1), UserStatus.ACTIVE);
        when(userRepository.findById(id)).thenReturn(java.util.Optional.of(entity));
        assertThat(lookupService.getUser(" " + id.toString().toUpperCase(java.util.Locale.ROOT) + " ")).isSameAs(entity);
        assertThat(lookupService.getUser(id.toString())).isSameAs(entity);

        // Syntax validation must not impose a version or variant restriction.
        UUID nil = new UUID(0L, 0L);
        when(userRepository.findById(nil)).thenReturn(Optional.empty());
        assertThatThrownBy(() -> lookupService.getUser(nil.toString())).isInstanceOf(AuthNotFoundException.class);
        verify(userRepository).findById(nil);
    }

    private static UserEntity buildUser(UUID id, String name, LocalDate dob, UserStatus status) {
        UserEntity entity = new UserEntity();
        entity.setId(id);
        entity.setName(name);
        entity.setEmail(name.toLowerCase().replace(" ", "") + "@example.com");
        entity.setPhone("+919800000001");
        entity.setPasswordHash("$2a$10$hash");
        entity.setDateOfBirth(dob);
        entity.setRegion("in-south");
        entity.setRole(UserRole.USER);
        entity.setStatus(status);
        entity.setCreatedAt(Instant.parse("2026-12-20T00:00:00Z"));
        return entity;
    }
}

