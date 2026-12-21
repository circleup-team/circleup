package com.circleup.group.grpc;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;

import com.circleup.group.group.GroupMemberRepository;
import com.circleup.group.group.GroupRepository;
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

class GroupGrpcServerLifecycleTest {

    @TempDir
    Path tempDir;

    @Test
    void defaultsPortTo9087AndRejectsInvalidProperties() {
        GroupGrpcProperties defaults = new GroupGrpcProperties(null, null, null, null);
        assertThat(defaults.resolvedPort()).isEqualTo(9087);
        assertThat(defaults.isEnabled()).isTrue();
        assertThat(defaults.shutdownTimeout()).isEqualTo(Duration.ofSeconds(10));

        assertThatThrownBy(() -> new GroupGrpcProperties(70000, true, Duration.ofSeconds(5), null))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> new GroupGrpcProperties(9087, true, Duration.ZERO, null))
                .isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    void startsWithExplicitTlsPathsAndShutsDownCleanly() throws Exception {
        Path certsRoot = tempDir.resolve("certs");
        generateGroupCertBundle(certsRoot, tempDir.resolve("work"));

        Path certPath = certsRoot.resolve("group-service").resolve("group-service.crt");
        Path keyPath = certsRoot.resolve("group-service").resolve("group-service.key");
        Path caPath = certsRoot.resolve("ca").resolve("ca.crt");

        GroupGrpcService grpcService = new GroupGrpcService(
                mock(GroupRepository.class),
                mock(GroupMemberRepository.class),
                mock(GroupMemberCache.class)
        );
        GroupGrpcProperties properties = new GroupGrpcProperties(
                0,
                true,
                Duration.ofSeconds(5),
                new GroupGrpcProperties.Tls(certPath.toString(), keyPath.toString(), caPath.toString())
        );
        GroupGrpcServerLifecycle lifecycle = new GroupGrpcServerLifecycle(
                grpcService,
                properties,
                tempDir.resolve("unused").toString()
        );

        try {
            lifecycle.start();
            int firstPort = lifecycle.getPort();
            assertThat(lifecycle.isRunning()).isTrue();
            assertThat(firstPort).isPositive();

            lifecycle.start();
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
    void failsClosedWhenExplicitTlsPathsArePartialOrMissing() {
        GroupGrpcService grpcService = new GroupGrpcService(
                mock(GroupRepository.class),
                mock(GroupMemberRepository.class),
                mock(GroupMemberCache.class)
        );

        GroupGrpcServerLifecycle partialLifecycle = new GroupGrpcServerLifecycle(
                grpcService,
                new GroupGrpcProperties(0, true, Duration.ofSeconds(2),
                        new GroupGrpcProperties.Tls("/tmp/cert.crt", "", "")),
                tempDir.resolve("missing-certs").toString()
        );
        assertThatThrownBy(partialLifecycle::start)
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("mTLS");

        GroupGrpcServerLifecycle missingLifecycle = new GroupGrpcServerLifecycle(
                grpcService,
                new GroupGrpcProperties(0, true, Duration.ofSeconds(2), null),
                tempDir.resolve("missing-certs").toString()
        );
        assertThatThrownBy(missingLifecycle::start)
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("group-service");
    }

    private static void generateGroupCertBundle(Path certsRoot, Path workDir) throws Exception {
        Path caDir = certsRoot.resolve("ca");
        Path groupDir = certsRoot.resolve("group-service");
        Files.createDirectories(caDir);
        Files.createDirectories(groupDir);
        Files.createDirectories(workDir);

        char[] pass = "testpass".toCharArray();
        String passStr = new String(pass);
        String keytool = Path.of(System.getProperty("java.home"), "bin", "keytool").toString();

        Path caP12 = workDir.resolve("ca.p12");
        runKeytool(keytool, "-genkeypair", "-alias", "ca", "-keyalg", "RSA", "-keysize", "2048",
                "-dname", "CN=CircleUp Test CA,O=CircleUp", "-validity", "30",
                "-ext", "bc:c=ca:true,pathlen:0", "-ext", "ku:c=keyCertSign,cRLSign",
                "-keystore", caP12.toString(), "-storetype", "PKCS12", "-storepass", passStr);
        runKeytool(keytool, "-exportcert", "-rfc", "-alias", "ca",
                "-keystore", caP12.toString(), "-storepass", passStr,
                "-file", caDir.resolve("ca.crt").toString());

        Path ks = workDir.resolve("group.p12");
        Path csr = workDir.resolve("group.csr");
        runKeytool(keytool, "-genkeypair", "-alias", "group-service", "-keyalg", "RSA", "-keysize", "2048",
                "-dname", "CN=group-service,O=CircleUp", "-validity", "30",
                "-keystore", ks.toString(), "-storetype", "PKCS12", "-storepass", passStr);
        runKeytool(keytool, "-certreq", "-alias", "group-service",
                "-keystore", ks.toString(), "-storepass", passStr, "-file", csr.toString());
        runKeytool(keytool, "-gencert", "-rfc", "-alias", "ca",
                "-keystore", caP12.toString(), "-storepass", passStr,
                "-infile", csr.toString(), "-outfile", groupDir.resolve("group-service.crt").toString(),
                "-validity", "30", "-ext", "bc:c=ca:false",
                "-ext", "ku:c=digitalSignature,keyEncipherment",
                "-ext", "eku=serverAuth,clientAuth",
                "-ext", "san=dns:group-service,dns:localhost,ip:127.0.0.1");

        KeyStore store = KeyStore.getInstance("PKCS12");
        try (InputStream in = Files.newInputStream(ks)) {
            store.load(in, pass);
        }
        Key key = store.getKey("group-service", pass);
        String encoded = Base64.getMimeEncoder(64, new byte[]{'\n'}).encodeToString(key.getEncoded());
        String pemHeader = "-----BEGIN " + "PRIVATE KEY-----\n";
        String pemFooter = "\n-----END " + "PRIVATE KEY-----\n";
        Files.writeString(
                groupDir.resolve("group-service.key"),
                pemHeader + encoded + pemFooter,
                StandardCharsets.UTF_8
        );
    }

    private static void runKeytool(String... args) throws Exception {
        Process p = new ProcessBuilder(args).redirectErrorStream(true).start();
        String out = new String(p.getInputStream().readAllBytes(), StandardCharsets.UTF_8);
        if (p.waitFor() != 0) {
            throw new IllegalStateException("keytool failed: " + out);
        }
    }
}
