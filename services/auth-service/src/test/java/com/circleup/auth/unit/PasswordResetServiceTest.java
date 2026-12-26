package com.circleup.auth.unit;

import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;

import com.circleup.auth.config.PasswordResetProperties;
import com.circleup.auth.dto.ResetPasswordRequest;
import com.circleup.auth.exception.AuthRuleViolationException;
import com.circleup.auth.repository.AuthAuditLogRepository;
import com.circleup.auth.repository.PasswordResetTokenRepository;
import com.circleup.auth.repository.RefreshTokenRepository;
import com.circleup.auth.repository.UserRepository;
import com.circleup.auth.service.AuthRedisSecurityStore;
import com.circleup.auth.service.PasswordResetMailer;
import com.circleup.auth.service.PasswordResetService;
import com.circleup.auth.service.UserProfileCache;
import java.security.SecureRandom;
import java.time.Clock;
import org.junit.jupiter.api.Test;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.transaction.PlatformTransactionManager;

class PasswordResetServiceTest {

    @Test
    void doesNothingWhileTheFeatureIsOff() {
        UserRepository users = mock(UserRepository.class);
        AuthRedisSecurityStore redis = mock(AuthRedisSecurityStore.class);
        PasswordResetService service = new PasswordResetService(
                users, mock(PasswordResetTokenRepository.class), mock(RefreshTokenRepository.class),
                mock(AuthAuditLogRepository.class), redis, mock(UserProfileCache.class), mock(PasswordEncoder.class),
                mock(PasswordResetMailer.class), new PasswordResetProperties(null, null, null, null, 0, 0),
                mock(PlatformTransactionManager.class), Clock.systemUTC(), new SecureRandom(), false);

        assertThatThrownBy(() -> service.requestReset("asha@example.com", "203.0.113.1"))
                .isInstanceOf(AuthRuleViolationException.class)
                .extracting("code").isEqualTo("FEATURE_DISABLED");
        assertThatThrownBy(() -> service.resetPassword(new ResetPasswordRequest("token", "NewPass34")))
                .isInstanceOf(AuthRuleViolationException.class)
                .extracting("code").isEqualTo("FEATURE_DISABLED");
        verifyNoInteractions(users, redis);
    }
}
