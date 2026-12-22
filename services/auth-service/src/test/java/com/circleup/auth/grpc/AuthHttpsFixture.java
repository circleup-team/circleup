package com.circleup.auth.grpc;

import io.restassured.specification.RequestSpecification;
import java.net.http.HttpClient;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.KeyFactory;
import java.security.KeyStore;
import java.security.cert.CertificateFactory;
import java.security.cert.X509Certificate;
import java.security.spec.PKCS8EncodedKeySpec;
import java.util.Base64;
import javax.net.ssl.KeyManagerFactory;
import javax.net.ssl.SSLContext;
import javax.net.ssl.TrustManagerFactory;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

/** Per-test-JVM CA. Both embedded HTTPS and the clients verify certificates. */
public abstract class AuthHttpsFixture {
    static final Path ROOT;
    private static final KeyStore TRUST;

    static {
        try {
            Path temp = Files.createTempDirectory("auth-https-");
            Runtime.getRuntime().addShutdownHook(new Thread(() -> TestMtlsCertSupport.deleteRecursively(temp)));
            ROOT = TestMtlsCertSupport.createBundle(temp).certsRoot();
            TRUST = trust(ROOT);
        } catch (Exception ex) {
            throw new ExceptionInInitializerError(ex);
        }
    }

    @DynamicPropertySource
    static void httpsProperties(DynamicPropertyRegistry registry) {
        registry.add("circleup.certs.dir", ROOT::toString);
    }

    protected static RequestSpecification given() {
        return io.restassured.RestAssured.given().baseUri("https://localhost").trustStore(TRUST);
    }

    static X509Certificate cert(Path path) throws Exception {
        try (var in = Files.newInputStream(path)) {
            return (X509Certificate) CertificateFactory.getInstance("X.509").generateCertificate(in);
        }
    }

    private static KeyStore trust(Path root) throws Exception {
        KeyStore trust = KeyStore.getInstance("PKCS12");
        trust.load(null, null);
        trust.setCertificateEntry("ca", cert(root.resolve("ca/ca.crt")));
        return trust;
    }

    static HttpClient client(Path root, String name) throws Exception {
        var tm = TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm());
        tm.init(trust(root));
        var ssl = SSLContext.getInstance("TLS");
        KeyManagerFactory km = null;
        if (name != null) {
            Path folder = root.resolve(name);
            String pem = Files.readString(folder.resolve(name + ".key"))
                    .replace("-----BEGIN PRIVATE KEY-----", "").replace("-----END PRIVATE KEY-----", "");
            var key = KeyFactory.getInstance("RSA").generatePrivate(
                    new PKCS8EncodedKeySpec(Base64.getMimeDecoder().decode(pem)));
            KeyStore keys = KeyStore.getInstance("PKCS12");
            keys.load(null, null);
            keys.setKeyEntry(name, key, new char[0], new X509Certificate[]{cert(folder.resolve(name + ".crt"))});
            km = KeyManagerFactory.getInstance(KeyManagerFactory.getDefaultAlgorithm());
            km.init(keys, new char[0]);
        }
        ssl.init(km == null ? null : km.getKeyManagers(), tm.getTrustManagers(), null);
        return HttpClient.newBuilder().sslContext(ssl).build();
    }
}
