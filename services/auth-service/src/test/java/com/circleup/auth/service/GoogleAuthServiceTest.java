package com.circleup.auth.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.circleup.auth.dto.AuthResponse;
import com.circleup.auth.dto.GoogleCompleteRequest;
import com.circleup.auth.dto.GoogleSignInResponse;
import com.circleup.auth.entity.UserEntity;
import com.circleup.auth.entity.UserRole;
import com.circleup.auth.entity.UserStatus;
import com.circleup.auth.exception.AccountBlockedException;
import com.circleup.auth.exception.AuthConflictException;
import com.circleup.auth.exception.AuthRuleViolationException;
import com.circleup.auth.repository.RefreshTokenRepository;
import com.circleup.auth.repository.UserRepository;
import com.circleup.auth.rules.AuthRuleService;
import java.security.SecureRandom;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.http.HttpStatus;
import org.springframework.security.crypto.password.PasswordEncoder;

/**
 * Unit tests for {@link GoogleAuthService}: sign in by Google id, link an existing email (revoking sessions),
 * first-time sign-up (PROFILE_REQUIRED then complete), blocked accounts, and the conflict cases. In the same
 * package as the service so the package-private {@link AuthService#issueTokenPair} can be stubbed and verified.
 */
class GoogleAuthServiceTest {

    private static final Instant NOW = Instant.parse("2026-12-20T12:00:00Z");
    private static final GoogleIdentity IDENTITY =
            new GoogleIdentity("google-sub-123", "user@example.com", "Ada Lovelace");
    private static final AuthResponse SESSION =
            new AuthResponse("access", "refresh", "Bearer", 900L, null);

    private GoogleIdTokenVerifier verifier;
    private GoogleSignupTokenService signupTokens;
    private UserRepository userRepository;
    private RefreshTokenRepository refreshTokenRepository;
    private AuthRuleService authRuleService;
    private PasswordEncoder passwordEncoder;
    private AuthService authService;
    private UserProfileCache userProfileCache;
    private GoogleAuthService service;

    @BeforeEach
    void setUp() {
        verifier = mock(GoogleIdTokenVerifier.class);
        signupTokens = mock(GoogleSignupTokenService.class);
        userRepository = mock(UserRepository.class);
        refreshTokenRepository = mock(RefreshTokenRepository.class);
        authRuleService = mock(AuthRuleService.class);
        passwordEncoder = mock(PasswordEncoder.class);
        authService = mock(AuthService.class);
        userProfileCache = mock(UserProfileCache.class);
        service = new GoogleAuthService(
                verifier, signupTokens, userRepository, refreshTokenRepository, authRuleService,
                passwordEncoder, authService, userProfileCache,
                Clock.fixed(NOW, ZoneOffset.UTC), new SecureRandom());

        when(verifier.verify(any())).thenReturn(IDENTITY);
    }

    private static UserEntity user(UserStatus status, String googleSub) {
        UserEntity user = new UserEntity();
        user.setId(UUID.randomUUID());
        user.setEmail(IDENTITY.email());
        user.setStatus(status);
        user.setGoogleSub(googleSub);
        return user;
    }

    // ---- signIn ---------------------------------------------------------------------------------

    @Test
    void signIn_newAccount_returnsProfileRequired() {
        when(userRepository.findByGoogleSubForUpdate(IDENTITY.subject())).thenReturn(Optional.empty());
        when(userRepository.findForLogin(IDENTITY.email())).thenReturn(Optional.empty());
        when(signupTokens.issue(IDENTITY)).thenReturn("signup-token");

        GoogleSignInResponse response = service.signIn("credential", "agent");

        assertThat(response.status()).isEqualTo(GoogleSignInResponse.PROFILE_REQUIRED);
        assertThat(response.signupToken()).isEqualTo("signup-token");
        assertThat(response.email()).isEqualTo(IDENTITY.email());
        assertThat(response.name()).isEqualTo(IDENTITY.name());
        verify(authService, never()).issueTokenPair(any(), any(String.class), any());
    }

    @Test
    void signIn_knownGoogleSub_signsIn() {
        UserEntity existing = user(UserStatus.ACTIVE, IDENTITY.subject());
        when(userRepository.findByGoogleSubForUpdate(IDENTITY.subject())).thenReturn(Optional.of(existing));
        when(authService.issueTokenPair(existing, "agent", NOW)).thenReturn(SESSION);

        GoogleSignInResponse response = service.signIn("credential", "agent");

        assertThat(response.status()).isEqualTo(GoogleSignInResponse.SIGNED_IN);
        assertThat(response.session()).isEqualTo(SESSION);
    }

    @Test
    void signIn_blockedBySub_isRefused() {
        when(userRepository.findByGoogleSubForUpdate(IDENTITY.subject()))
                .thenReturn(Optional.of(user(UserStatus.BLOCKED, IDENTITY.subject())));

        assertThatThrownBy(() -> service.signIn("credential", "agent"))
                .isInstanceOf(AccountBlockedException.class);
        verify(authService, never()).issueTokenPair(any(), any(String.class), any());
    }

    @Test
    void signIn_linksExistingEmail_revokesSessionsAndSignsIn() {
        UserEntity existing = user(UserStatus.ACTIVE, null);
        when(userRepository.findByGoogleSubForUpdate(IDENTITY.subject())).thenReturn(Optional.empty());
        when(userRepository.findForLogin(IDENTITY.email())).thenReturn(Optional.of(existing));
        when(userRepository.saveAndFlush(any())).thenAnswer(inv -> inv.getArgument(0));
        when(authService.issueTokenPair(any(), eq("agent"), eq(NOW))).thenReturn(SESSION);

        GoogleSignInResponse response = service.signIn("credential", "agent");

        assertThat(response.status()).isEqualTo(GoogleSignInResponse.SIGNED_IN);
        assertThat(existing.getGoogleSub()).isEqualTo(IDENTITY.subject());
        verify(refreshTokenRepository).revokeAllActiveByUserId(existing.getId(), NOW);
        verify(userProfileCache).evictAfterCommit(existing.getId());
    }

    @Test
    void signIn_emailMatchesButBlocked_refusedBeforeLinking() {
        when(userRepository.findByGoogleSubForUpdate(IDENTITY.subject())).thenReturn(Optional.empty());
        when(userRepository.findForLogin(IDENTITY.email()))
                .thenReturn(Optional.of(user(UserStatus.BLOCKED, null)));

        assertThatThrownBy(() -> service.signIn("credential", "agent"))
                .isInstanceOf(AccountBlockedException.class);
        verify(userRepository, never()).saveAndFlush(any());
        verify(refreshTokenRepository, never()).revokeAllActiveByUserId(any(), any());
    }

    @Test
    void signIn_emailLinkedToDifferentSub_conflicts() {
        when(userRepository.findByGoogleSubForUpdate(IDENTITY.subject())).thenReturn(Optional.empty());
        when(userRepository.findForLogin(IDENTITY.email()))
                .thenReturn(Optional.of(user(UserStatus.ACTIVE, "some-other-sub")));

        assertThatThrownBy(() -> service.signIn("credential", "agent"))
                .isInstanceOf(AuthConflictException.class)
                .satisfies(ex -> assertThat(((AuthConflictException) ex).getCode())
                        .isEqualTo(GoogleAuthService.CODE_GOOGLE_ACCOUNT_MISMATCH));
    }

    // ---- complete -------------------------------------------------------------------------------

    private GoogleCompleteRequest completeRequest() {
        return new GoogleCompleteRequest("signup-token", "  5551234  ", LocalDate.of(2000, 1, 1), " IN ", null);
    }

    @Test
    void complete_createsUserAndIssuesTokens() {
        when(signupTokens.verify("signup-token")).thenReturn(IDENTITY);
        when(userRepository.existsByGoogleSub(IDENTITY.subject())).thenReturn(false);
        when(userRepository.existsByEmailIgnoreCase(IDENTITY.email())).thenReturn(false);
        when(userRepository.existsByPhone("5551234")).thenReturn(false);
        when(passwordEncoder.encode(any())).thenReturn("hashed");
        when(userRepository.saveAndFlush(any())).thenAnswer(inv -> inv.getArgument(0));
        when(authService.issueTokenPair(any(), eq("agent"), eq(NOW))).thenReturn(SESSION);

        AuthResponse response = service.complete(completeRequest(), "agent");

        assertThat(response).isEqualTo(SESSION);
        ArgumentCaptor<UserEntity> saved = ArgumentCaptor.forClass(UserEntity.class);
        verify(userRepository).saveAndFlush(saved.capture());
        UserEntity created = saved.getValue();
        assertThat(created.getName()).isEqualTo(IDENTITY.name());
        assertThat(created.getEmail()).isEqualTo(IDENTITY.email());
        assertThat(created.getPhone()).isEqualTo("5551234");
        assertThat(created.getRegion()).isEqualTo("IN");
        assertThat(created.getGoogleSub()).isEqualTo(IDENTITY.subject());
        assertThat(created.getDateOfBirth()).isEqualTo(LocalDate.of(2000, 1, 1));
        assertThat(created.getRole()).isEqualTo(UserRole.USER);
        assertThat(created.getStatus()).isEqualTo(UserStatus.ACTIVE);
        assertThat(created.getPasswordHash()).isEqualTo("hashed");
    }

    @Test
    void complete_enforcesAgeRuleBeforeCreating() {
        when(signupTokens.verify("signup-token")).thenReturn(IDENTITY);
        when(authRuleService.validateRegistrationEligibility(any(), any(), any()))
                .thenThrow(new AuthRuleViolationException(HttpStatus.UNPROCESSABLE_ENTITY, "R-AUTH-1", "too young"));

        assertThatThrownBy(() -> service.complete(completeRequest(), "agent"))
                .isInstanceOf(AuthRuleViolationException.class);
        verify(userRepository, never()).saveAndFlush(any());
    }

    @Test
    void complete_duplicateGoogleSub_conflicts() {
        when(signupTokens.verify("signup-token")).thenReturn(IDENTITY);
        when(userRepository.existsByGoogleSub(IDENTITY.subject())).thenReturn(true);

        assertThatThrownBy(() -> service.complete(completeRequest(), "agent"))
                .isInstanceOf(AuthConflictException.class)
                .satisfies(ex -> assertThat(((AuthConflictException) ex).getCode())
                        .isEqualTo(GoogleAuthService.CODE_ACCOUNT_EXISTS));
        verify(userRepository, never()).saveAndFlush(any());
    }

    @Test
    void complete_duplicateEmail_conflicts() {
        when(signupTokens.verify("signup-token")).thenReturn(IDENTITY);
        when(userRepository.existsByGoogleSub(IDENTITY.subject())).thenReturn(false);
        when(userRepository.existsByEmailIgnoreCase(IDENTITY.email())).thenReturn(true);

        assertThatThrownBy(() -> service.complete(completeRequest(), "agent"))
                .isInstanceOf(AuthConflictException.class)
                .satisfies(ex -> assertThat(((AuthConflictException) ex).getCode())
                        .isEqualTo(AuthService.CODE_DUPLICATE_EMAIL));
    }

    @Test
    void complete_duplicatePhone_conflicts() {
        when(signupTokens.verify("signup-token")).thenReturn(IDENTITY);
        when(userRepository.existsByGoogleSub(IDENTITY.subject())).thenReturn(false);
        when(userRepository.existsByEmailIgnoreCase(IDENTITY.email())).thenReturn(false);
        when(userRepository.existsByPhone("5551234")).thenReturn(true);

        assertThatThrownBy(() -> service.complete(completeRequest(), "agent"))
                .isInstanceOf(AuthConflictException.class)
                .satisfies(ex -> assertThat(((AuthConflictException) ex).getCode())
                        .isEqualTo(AuthService.CODE_DUPLICATE_PHONE));
    }
}
