package com.circleup.auth.unit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import com.circleup.auth.config.PasswordResetProperties;
import com.circleup.auth.service.PasswordResetMailer;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.mail.MailSendException;
import org.springframework.mail.SimpleMailMessage;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.mock.env.MockEnvironment;

@ExtendWith(OutputCaptureExtension.class)
class PasswordResetMailerTest {

    private static final UUID USER = UUID.randomUUID();
    private final JavaMailSender sender = mock(JavaMailSender.class);

    @Test
    void withoutMailTheLinkIsLoggedOnlyInTheDevProfile(CapturedOutput output) {
        mailer("", "default").send(USER, "Asha", "asha@example.com", true, "secret-token-1");
        assertThat(output.getAll()).contains("reset link generated").contains(USER.toString())
                .doesNotContain("secret-token-1").doesNotContain("asha@example.com");

        mailer("", "dev").send(USER, "Asha", "asha@example.com", true, "secret-token-2");
        assertThat(output.getAll()).contains("https://web.test/reset-password?token=secret-token-2");
    }

    @Test
    void aMailFailureIsLoggedWithoutTheLinkOrTheAddress(CapturedOutput output) {
        doThrow(new MailSendException("refused asha@example.com secret-token-3"))
                .when(sender).send(any(SimpleMailMessage.class));

        mailer("mail.test", "dev").send(USER, "Asha", "asha@example.com", true, "secret-token-3");

        assertThat(output.getAll()).contains("password reset e-mail failed")
                .doesNotContain("secret-token-3").doesNotContain("asha@example.com");
    }

    @SuppressWarnings("unchecked")
    private PasswordResetMailer mailer(String host, String profile) {
        ObjectProvider<JavaMailSender> provider = mock(ObjectProvider.class);
        when(provider.getIfAvailable()).thenReturn(sender);
        MockEnvironment environment = new MockEnvironment();
        environment.setActiveProfiles(profile);
        return new PasswordResetMailer(provider,
                new PasswordResetProperties("https://web.test", null, null, null, 0, 0), environment, host);
    }
}
