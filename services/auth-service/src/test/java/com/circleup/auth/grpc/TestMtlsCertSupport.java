package com.circleup.auth.grpc;

import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.Key;
import java.security.KeyStore;
import java.util.Base64;
import java.util.Comparator;

/**
 * Generates isolated temporary C-01 PKCS#8 PEM mTLS certificate bundles via JDK {@code keytool}
 * for Auth gRPC server tests without writing certificates into the repository.
 */
public final class TestMtlsCertSupport {
    private static final String STORE_PASSWORD = java.util.UUID.randomUUID().toString();

    private TestMtlsCertSupport() {
    }

    public static CertBundle createBundle(Path baseDir) throws Exception {
        Path certsRoot = baseDir.resolve("certs");
        Path caDir = certsRoot.resolve("ca");
        Path workDir = baseDir.resolve("pki-work");
        Files.createDirectories(caDir);
        Files.createDirectories(workDir);

        char[] pass = STORE_PASSWORD.toCharArray();
        String keytool = Path.of(System.getProperty("java.home"), "bin", "keytool").toString();

        Path caP12 = workDir.resolve("ca.p12");
        runKeytool(keytool, "-genkeypair", "-alias", "ca", "-keyalg", "RSA", "-keysize", "2048",
                "-dname", "CN=CircleUp Test CA,O=CircleUp", "-validity", "30",
                "-ext", "bc:c=ca:true,pathlen:0", "-ext", "ku:c=keyCertSign,cRLSign",
                "-keystore", caP12.toString(), "-storetype", "PKCS12", "-storepass", STORE_PASSWORD);
        Path caCrt = caDir.resolve("ca.crt");
        runKeytool(keytool, "-exportcert", "-rfc", "-alias", "ca",
                "-keystore", caP12.toString(), "-storepass", STORE_PASSWORD, "-file", caCrt.toString());

        issueServiceCert(keytool, workDir, caP12, "ca", certsRoot.resolve("auth-service"), "auth-service",
                "dns:auth-service,dns:localhost,ip:127.0.0.1", pass);
        issueServiceCert(keytool, workDir, caP12, "ca", certsRoot.resolve("group-service"), "group-service",
                "dns:group-service,dns:localhost,ip:127.0.0.1", pass);

        Path rogueCaP12 = workDir.resolve("rogue-ca.p12");
        runKeytool(keytool, "-genkeypair", "-alias", "rogue-ca", "-keyalg", "RSA", "-keysize", "2048",
                "-dname", "CN=Rogue CA", "-validity", "30",
                "-ext", "bc:c=ca:true,pathlen:0", "-ext", "ku:c=keyCertSign",
                "-keystore", rogueCaP12.toString(), "-storetype", "PKCS12", "-storepass", STORE_PASSWORD);
        Path rogueDir = baseDir.resolve("rogue");
        issueServiceCert(keytool, workDir, rogueCaP12, "rogue-ca", rogueDir, "rogue",
                "dns:group-service,dns:localhost,ip:127.0.0.1", pass);

        return new CertBundle(certsRoot, caCrt, rogueDir.resolve("rogue.crt"), rogueDir.resolve("rogue.key"));
    }

    public static void issueGatewayFixtures(Path baseDir) throws Exception {
        Path work = baseDir.resolve("pki-work");
        String keytool = Path.of(System.getProperty("java.home"), "bin", "keytool").toString();
        for (String name : java.util.List.of("apisix", "expired", "serveronly", "wrong", "rogueGateway")) {
            boolean rogue = name.equals("rogueGateway");
            issueServiceCert(keytool, work, work.resolve(rogue ? "rogue-ca.p12" : "ca.p12"),
                    rogue ? "rogue-ca" : "ca", baseDir.resolve("certs").resolve(name), name,
                    name.equals("wrong") ? "dns:apisix.example" : "dns:apisix", STORE_PASSWORD.toCharArray());
        }
    }

    public static void deleteRecursively(Path root) {
        if (root == null || !Files.exists(root)) {
            return;
        }
        try (var walk = Files.walk(root)) {
            walk.sorted(Comparator.reverseOrder()).forEach(path -> {
                try {
                    Files.deleteIfExists(path);
                } catch (IOException ignored) {
                    // Best-effort temp test cleanup
                }
            });
        } catch (IOException ignored) {
            // Best-effort temp test cleanup
        }
    }

    private static void issueServiceCert(
            String keytool,
            Path workDir,
            Path caP12,
            String caAlias,
            Path outDir,
            String name,
            String sanExt,
            char[] pass
    ) throws Exception {
        Files.createDirectories(outDir);
        Path ks = workDir.resolve(name + ".p12");
        Path csr = workDir.resolve(name + ".csr");
        Path crt = outDir.resolve(name + ".crt");
        Path keyPem = outDir.resolve(name + ".key");

        runKeytool(keytool, "-genkeypair", "-alias", name, "-keyalg", "RSA", "-keysize", "2048",
                "-dname", "CN=" + (name.equals("wrong") ? "apisix" : name) + ",O=CircleUp", "-validity", "30",
                "-keystore", ks.toString(), "-storetype", "PKCS12", "-storepass", STORE_PASSWORD);
        runKeytool(keytool, "-certreq", "-alias", name,
                "-keystore", ks.toString(), "-storepass", STORE_PASSWORD, "-file", csr.toString());
        runKeytool(keytool, "-gencert", "-rfc", "-alias", caAlias,
                "-keystore", caP12.toString(), "-storepass", STORE_PASSWORD,
                "-infile", csr.toString(), "-outfile", crt.toString(),
                "-startdate", name.equals("expired") ? "-60d" : "-1d",
                "-validity", "30", "-ext", "bc:c=ca:false",
                "-ext", "ku:c=digitalSignature,keyEncipherment",
                "-ext", name.equals("serveronly") ? "eku=serverAuth" : "eku=serverAuth,clientAuth",
                "-ext", "san=" + sanExt);

        KeyStore store = KeyStore.getInstance("PKCS12");
        try (InputStream in = Files.newInputStream(ks)) {
            store.load(in, pass);
        }
        Key key = store.getKey(name, pass);
        String encoded = Base64.getMimeEncoder(64, new byte[]{'\n'}).encodeToString(key.getEncoded());
        Files.writeString(keyPem,
                "-----BEGIN PRIVATE KEY-----\n" + encoded + "\n-----END PRIVATE KEY-----\n",
                StandardCharsets.UTF_8);
    }

    private static void runKeytool(String... args) throws Exception {
        Process p = new ProcessBuilder(args).redirectErrorStream(true).start();
        String output = new String(p.getInputStream().readAllBytes(), StandardCharsets.UTF_8);
        if (p.waitFor() != 0) {
            throw new IllegalStateException("keytool failed: " + output);
        }
    }

    public record CertBundle(Path certsRoot, Path caCert, Path rogueCert, Path rogueKey) {
    }
}

