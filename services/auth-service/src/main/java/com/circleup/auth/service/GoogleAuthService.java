package com.circleup.auth.service;

import com.circleup.auth.dto.AuthResponse;
import com.circleup.auth.dto.GoogleCompleteRequest;
import com.circleup.auth.dto.GoogleSignInResponse;
import com.circleup.auth.entity.UserEntity;
import com.circleup.auth.entity.UserRole;
import com.circleup.auth.entity.UserStatus;
import com.circleup.auth.exception.AccountBlockedException;
import com.circleup.auth.exception.AuthConflictException;
import com.circleup.auth.repository.RefreshTokenRepository;
import com.circleup.auth.repository.UserRepository;
import com.circleup.auth.rules.AuthRuleService;
import java.security.SecureRandom;
import java.time.Clock;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.Base64;
import java.util.Objects;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * "Continue with Google": a Google account that was verified server-side signs in to, links to, or
 * (after a second step) creates a CircleUp account.
 *
 * <ol>
 *   <li>Known Google account id ({@code sub}) -> sign in.</li>
 *   <li>Unknown id but the verified email already has a CircleUp account -> link it, then sign in. Linking
 *       ends every existing session of that account, so anyone who got in earlier (for example someone who
 *       registered with this email address before its real owner did) is logged out.</li>
 *   <li>Neither -> nothing is created yet. A signed token is returned and the browser asks for date of
 *       birth, phone and region. {@link #complete} then applies the same registration rules as the normal
 *       sign-up.</li>
 * </ol>
 */
@Service
public class GoogleAuthService {

    public static final String CODE_GOOGLE_ACCOUNT_MISMATCH = "GOOGLE_ACCOUNT_MISMATCH";
    public static final String CODE_ACCOUNT_EXISTS = "ACCOUNT_EXISTS";

    private static final Logger log = LoggerFactory.getLogger(GoogleAuthService.class);

    private final GoogleIdTokenVerifier verifier;
    private final GoogleSignupTokenService signupTokens;
    private final UserRepository userRepository;
    private final RefreshTokenRepository refreshTokenRepository;
    private final AuthRuleService authRuleService;
    private final PasswordEncoder passwordEncoder;
    private final AuthService authService;
    private final UserProfileCache userProfileCache;
    private final Clock clock;
    private final SecureRandom secureRandom;

    public GoogleAuthService(
            GoogleIdTokenVerifier verifier,
            GoogleSignupTokenService signupTokens,
            UserRepository userRepository,
            RefreshTokenRepository refreshTokenRepository,
            AuthRuleService authRuleService,
            PasswordEncoder passwordEncoder,
            AuthService authService,
            UserProfileCache userProfileCache,
            Clock clock,
            SecureRandom secureRandom
    ) {
        this.verifier = Objects.requireNonNull(verifier, "verifier must not be null");
        this.signupTokens = Objects.requireNonNull(signupTokens, "signupTokens must not be null");
        this.userRepository = Objects.requireNonNull(userRepository, "userRepository must not be null");
        this.refreshTokenRepository = Objects.requireNonNull(
                refreshTokenRepository, "refreshTokenRepository must not be null");
        this.authRuleService = Objects.requireNonNull(authRuleService, "authRuleService must not be null");
        this.passwordEncoder = Objects.requireNonNull(passwordEncoder, "passwordEncoder must not be null");
        this.authService = Objects.requireNonNull(authService, "authService must not be null");
        this.userProfileCache = Objects.requireNonNull(userProfileCache, "userProfileCache must not be null");
        this.clock = Objects.requireNonNull(clock, "clock must not be null");
        this.secureRandom = Objects.requireNonNull(secureRandom, "secureRandom must not be null");
    }

    @Transactional
    public GoogleSignInResponse signIn(String credential, String userAgent) {
        GoogleIdentity identity = verifier.verify(credential);
        Instant now = Instant.now(clock);

        UserEntity user = userRepository.findByGoogleSubForUpdate(identity.subject()).orElse(null);
        if (user == null) {
            UserEntity sameEmail = userRepository.findForLogin(identity.email()).orElse(null);
            if (sameEmail != null) {
                if (sameEmail.getStatus() == UserStatus.BLOCKED) {
                    throw new AccountBlockedException(AuthService.CODE_ACCOUNT_BLOCKED, "Account is blocked");
                }
                if (sameEmail.getGoogleSub() != null) {
                    throw new AuthConflictException(
                            CODE_GOOGLE_ACCOUNT_MISMATCH,
                            "This email is already linked to a different Google account");
                }
                user = linkGoogleAccount(sameEmail, identity.subject(), now);
            }
        }

        if (user == null) {
            return GoogleSignInResponse.profileRequired(
                    signupTokens.issue(identity), identity.email(), identity.name());
        }
        if (user.getStatus() == UserStatus.BLOCKED) {
            throw new AccountBlockedException(AuthService.CODE_ACCOUNT_BLOCKED, "Account is blocked");
        }
        log.info("google sign-in ok userId={}", user.getId());
        return GoogleSignInResponse.signedIn(authService.issueTokenPair(user, userAgent, now));
    }

    @Transactional
    public AuthResponse complete(GoogleCompleteRequest request, String userAgent) {
        Objects.requireNonNull(request, "request must not be null");
        GoogleIdentity identity = signupTokens.verify(request.signupToken());

        String phone = request.phone().trim();
        String region = request.region().trim();
        String orgId = (request.orgId() == null || request.orgId().isBlank()) ? null : request.orgId().trim();

        authRuleService.validateRegistrationEligibility(request.dateOfBirth(), orgId, region);

        if (userRepository.existsByGoogleSub(identity.subject())) {
            throw new AuthConflictException(CODE_ACCOUNT_EXISTS, "Account already exists. Continue with Google to sign in.");
        }
        if (userRepository.existsByEmailIgnoreCase(identity.email())) {
            throw new AuthConflictException(AuthService.CODE_DUPLICATE_EMAIL, "Email is already registered");
        }
        if (userRepository.existsByPhone(phone)) {
            throw new AuthConflictException(AuthService.CODE_DUPLICATE_PHONE, "Phone number is already registered");
        }

        Instant now = Instant.now(clock);
        UserEntity user = new UserEntity();
        user.setName(identity.name());
        user.setEmail(identity.email());
        user.setPhone(phone);
        // Nobody knows this password: the account signs in with Google until a password reset sets one.
        user.setPasswordHash(passwordEncoder.encode(randomSecret()));
        user.setHasPassword(false);
        user.setGoogleSub(identity.subject());
        user.setDateOfBirth(request.dateOfBirth());
        user.setRegion(region);
        user.setOrgId(orgId);
        user.setRole(UserRole.USER);
        user.setStatus(UserStatus.ACTIVE);
        user.setCreatedAt(now);
        user.setUpdatedAt(now);

        UserEntity saved = userRepository.saveAndFlush(user);
        log.info("google sign-up ok userId={}", saved.getId());
        return authService.issueTokenPair(saved, userAgent, now);
    }

    private UserEntity linkGoogleAccount(UserEntity user, String googleSub, Instant now) {
        user.setGoogleSub(googleSub);
        Instant next = now.truncatedTo(ChronoUnit.MICROS);
        Instant previous = user.getTokensValidAfter();
        user.setTokensValidAfter(previous != null && !next.isAfter(previous) ? previous.plusNanos(1000) : next);
        user.setUpdatedAt(now);
        UserEntity saved = userRepository.saveAndFlush(user);
        refreshTokenRepository.revokeAllActiveByUserId(saved.getId(), now);
        userProfileCache.evictAfterCommit(saved.getId());
        log.info("google account linked userId={} (existing sessions revoked)", saved.getId());
        return saved;
    }

    private String randomSecret() {
        byte[] bytes = new byte[32];
        secureRandom.nextBytes(bytes);
        return Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
    }
}
