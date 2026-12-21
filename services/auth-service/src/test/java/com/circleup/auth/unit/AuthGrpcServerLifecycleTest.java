package com.circleup.auth.unit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;

import com.circleup.auth.config.GrpcProperties;
import com.circleup.auth.grpc.server.AuthGrpcServerLifecycle;
import com.circleup.auth.grpc.server.AuthGrpcService;
import com.circleup.auth.mapper.AuthProtoMapper;
import com.circleup.auth.rules.AuthRuleService;
import com.circleup.auth.service.AuthUserLookupService;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.Key;
import java.security.KeyStore;
import java.time.Duration;
import java.util.Base64;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

class AuthGrpcServerLifecycleTest {

    @TempDir
    Path tempDir;

    @Test
    void startsOnceIgnoresDuplicateStartAndShutsDownGracefully() throws Exception {
        Path certsRoot = tempDir.resolve("certs");
        generateAuthCertBundle(certsRoot, tempDir.resolve("work"));

        AuthGrpcService grpcService = new AuthGrpcService(
                mock(AuthRuleService.class),
                mock(AuthUserLookupService.class),
                new AuthProtoMapper()
        );
        AuthGrpcServerLifecycle lifecycle = new AuthGrpcServerLifecycle(
                grpcService,
                new GrpcProperties(0, true, Duration.ofSeconds(5)),
                certsRoot.toString()
        );

        try {
            assertThat(lifecycle.isRunning()).isFalse();
            assertThat(lifecycle.getPort()).isEqualTo(-1);

            lifecycle.start();
            int firstPort = lifecycle.getPort();
            assertThat(lifecycle.isRunning()).isTrue();
            assertThat(firstPort).isPositive();

            // Duplicate start() must be a safe no-op preserving the existing server port
            lifecycle.start();
            assertThat(lifecycle.isRunning()).isTrue();
            assertThat(lifecycle.getPort()).isEqualTo(firstPort);

            boolean[] callbackRan = {false};
            lifecycle.stop(() -> callbackRan[0] = true);
            assertThat(callbackRan[0]).isTrue();
            assertThat(lifecycle.isRunning()).isFalse();
            assertThat(lifecycle.getPort()).isEqualTo(-1);
        } finally {
            lifecycle.destroy();
        }
    }

    @Test
    void failsClearlyWhenMandatoryMtlsCertificatesAreMissing() {
        AuthGrpcService grpcService = new AuthGrpcService(
                mock(AuthRuleService.class),
                mock(AuthUserLookupService.class),
                new AuthProtoMapper()
        );
        Path missingCerts = tempDir.resolve("missing-certs");
        AuthGrpcServerLifecycle lifecycle = new AuthGrpcServerLifecycle(
                grpcService,
                new GrpcProperties(0, true, Duration.ofSeconds(2)),
                missingCerts.toString()
        );

        assertThatThrownBy(lifecycle::start)
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("auth-service")
                .hasMessageContaining("mTLS");
        assertThat(lifecycle.isRunning()).isFalse();
        assertThat(lifecycle.getPort()).isEqualTo(-1);
    }

    @Test
    void rejectsInvalidPortConfiguration() {
        assertThatThrownBy(() -> new GrpcProperties(70000, true, Duration.ofSeconds(5)))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> new GrpcProperties(9081, true, Duration.ZERO))
                .isInstanceOf(IllegalArgumentException.class);
    }

    private static void generateAuthCertBundle(Path certsRoot, Path workDir) throws Exception {
        Path caDir = certsRoot.resolve("ca");
        Path authDir = certsRoot.resolve("auth-service");
        Files.createDirectories(caDir);
        Files.createDirectories(authDir);
        Files.createDirectories(workDir);

        char[] pass = "changeit".toCharArray();
        String keytool = Path.of(System.getProperty("java.home"), "bin", "keytool").toString();

        Path caP12 = workDir.resolve("ca.p12");
        runKeytool(keytool, "-genkeypair", "-alias", "ca", "-keyalg", "RSA", "-keysize", "2048",
                "-dname", "CN=CircleUp Test CA,O=CircleUp", "-validity", "30",
                "-ext", "bc:c=ca:true,pathlen:0", "-ext", "ku:c=keyCertSign,cRLSign",
                "-keystore", caP12.toString(), "-storetype", "PKCS12", "-storepass", "changeit");
        runKeytool(keytool, "-exportcert", "-rfc", "-alias", "ca",
                "-keystore", caP12.toString(), "-storepass", "changeit",
                "-file", caDir.resolve("ca.crt").toString());

        Path ks = workDir.resolve("auth.p12");
        Path csr = workDir.resolve("auth.csr");
        runKeytool(keytool, "-genkeypair", "-alias", "auth-service", "-keyalg", "RSA", "-keysize", "2048",
                "-dname", "CN=auth-service,O=CircleUp", "-validity", "30",
                "-keystore", ks.toString(), "-storetype", "PKCS12", "-storepass", "changeit");
        runKeytool(keytool, "-certreq", "-alias", "auth-service",
                "-keystore", ks.toString(), "-storepass", "changeit", "-file", csr.toString());
        runKeytool(keytool, "-gencert", "-rfc", "-alias", "ca",
                "-keystore", caP12.toString(), "-storepass", "changeit",
                "-infile", csr.toString(), "-outfile", authDir.resolve("auth-service.crt").toString(),
                "-validity", "30", "-ext", "bc:c=ca:false",
                "-ext", "ku:c=digitalSignature,keyEncipherment",
                "-ext", "eku=serverAuth,clientAuth",
                "-ext", "san=dns:auth-service,dns:localhost,ip:127.0.0.1");

        KeyStore store = KeyStore.getInstance("PKCS12");
        try (InputStream in = Files.newInputStream(ks)) {
            store.load(in, pass);
        }
        Key key = store.getKey("auth-service", pass);
        String encoded = Base64.getMimeEncoder(64, new byte[]{'\n'}).encodeToString(key.getEncoded());
        Files.writeString(authDir.resolve("auth-service.key"),
                "-----BEGIN PRIVATE KEY-----\n" + encoded + "\n-----END PRIVATE KEY-----\n",
                StandardCharsets.UTF_8);
    }

    private static void runKeytool(String... args) throws Exception {
        Process p = new ProcessBuilder(args).redirectErrorStream(true).start();
        String out = new String(p.getInputStream().readAllBytes(), StandardCharsets.UTF_8);
        if (p.waitFor() != 0) {
            throw new IllegalStateException("keytool failed: " + out);
        }
    }
}

