package com.circleup.events.grpc;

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
 * Makes a throwaway CircleUp CA with certificates for {@code events-service} and
 * {@code group-service}, laid out as {@code infra/certs} does, plus a client certificate signed by
 * a different CA. Uses the JDK's keytool, so nothing is written into the repository.
 */
public final class TestMtlsCerts {

    private static final String PASSWORD = "changeit";

    private TestMtlsCerts() {
    }

    /**
     * @param certsRoot what {@code circleup.certs.dir} points at
     * @param rogueCert a client certificate of a CA the services do not trust
     */
    public record Bundle(Path certsRoot, Path caCert, Path rogueCert, Path rogueKey) {
    }

    public static Bundle create(Path baseDir) throws Exception {
        Path certsRoot = baseDir.resolve("certs");
        Path work = baseDir.resolve("work");
        Files.createDirectories(certsRoot.resolve("ca"));
        Files.createDirectories(work);
        String keytool = Path.of(System.getProperty("java.home"), "bin", "keytool").toString();

        Path ca = work.resolve("ca.p12");
        keytool(keytool, "-genkeypair", "-alias", "ca", "-keyalg", "RSA", "-keysize", "2048",
                "-dname", "CN=CircleUp Test CA,O=CircleUp", "-validity", "30",
                "-ext", "bc:c=ca:true,pathlen:0", "-ext", "ku:c=keyCertSign,cRLSign",
                "-keystore", ca.toString(), "-storetype", "PKCS12", "-storepass", PASSWORD);
        Path caCert = certsRoot.resolve("ca").resolve("ca.crt");
        keytool(keytool, "-exportcert", "-rfc", "-alias", "ca", "-keystore", ca.toString(),
                "-storepass", PASSWORD, "-file", caCert.toString());

        for (String service : new String[]{"events-service", "group-service"}) {
            issue(keytool, work, ca, "ca", certsRoot.resolve(service), service);
        }

        Path rogueCa = work.resolve("rogue-ca.p12");
        keytool(keytool, "-genkeypair", "-alias", "rogue-ca", "-keyalg", "RSA", "-keysize", "2048",
                "-dname", "CN=Rogue CA", "-validity", "30",
                "-ext", "bc:c=ca:true,pathlen:0", "-ext", "ku:c=keyCertSign",
                "-keystore", rogueCa.toString(), "-storetype", "PKCS12", "-storepass", PASSWORD);
        Path rogueDir = baseDir.resolve("rogue");
        issue(keytool, work, rogueCa, "rogue-ca", rogueDir, "rogue");

        return new Bundle(certsRoot, caCert, rogueDir.resolve("rogue.crt"), rogueDir.resolve("rogue.key"));
    }

    public static void delete(Path root) {
        if (root == null || !Files.exists(root)) {
            return;
        }
        try (var paths = Files.walk(root)) {
            paths.sorted(Comparator.reverseOrder()).forEach(path -> {
                try {
                    Files.deleteIfExists(path);
                } catch (IOException ignored) {
                    // A temporary directory; the OS cleans up what is left.
                }
            });
        } catch (IOException ignored) {
            // Same.
        }
    }

    /** Writes {@code <name>.crt} and a PKCS#8 {@code <name>.key} into {@code outDir}. */
    private static void issue(String keytool, Path work, Path caStore, String caAlias, Path outDir, String name)
            throws Exception {
        Files.createDirectories(outDir);
        Path store = work.resolve(name + ".p12");
        Path csr = work.resolve(name + ".csr");
        keytool(keytool, "-genkeypair", "-alias", name, "-keyalg", "RSA", "-keysize", "2048",
                "-dname", "CN=" + name + ",O=CircleUp", "-validity", "30",
                "-keystore", store.toString(), "-storetype", "PKCS12", "-storepass", PASSWORD);
        keytool(keytool, "-certreq", "-alias", name, "-keystore", store.toString(), "-storepass", PASSWORD,
                "-file", csr.toString());
        keytool(keytool, "-gencert", "-rfc", "-alias", caAlias, "-keystore", caStore.toString(),
                "-storepass", PASSWORD, "-infile", csr.toString(), "-outfile", outDir.resolve(name + ".crt").toString(),
                "-validity", "30", "-ext", "bc:c=ca:false", "-ext", "ku:c=digitalSignature,keyEncipherment",
                "-ext", "eku=serverAuth,clientAuth",
                "-ext", "san=dns:" + name + ",dns:localhost,ip:127.0.0.1");

        KeyStore keyStore = KeyStore.getInstance("PKCS12");
        try (InputStream in = Files.newInputStream(store)) {
            keyStore.load(in, PASSWORD.toCharArray());
        }
        Key key = keyStore.getKey(name, PASSWORD.toCharArray());
        String pem = Base64.getMimeEncoder(64, new byte[]{'\n'}).encodeToString(key.getEncoded());
        Files.writeString(outDir.resolve(name + ".key"),
                "-----BEGIN PRIVATE KEY-----\n" + pem + "\n-----END PRIVATE KEY-----\n", StandardCharsets.UTF_8);
    }

    private static void keytool(String... command) throws Exception {
        Process process = new ProcessBuilder(command).redirectErrorStream(true).start();
        String output = new String(process.getInputStream().readAllBytes(), StandardCharsets.UTF_8);
        if (process.waitFor() != 0) {
            throw new IllegalStateException("keytool failed: " + output);
        }
    }
}
