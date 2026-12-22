package com.circleup.common.security;

import jakarta.servlet.http.HttpServletRequest;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.GeneralSecurityException;
import java.security.cert.CertificateFactory;
import java.security.cert.X509Certificate;
import java.util.List;

/**
 * Authenticates only the direct C-01 APISIX leaf supplied by a TLS servlet connector.
 * The connector validates the chain and proof of key possession. Also verify the
 * direct signer here so a wider container trust store cannot grant gateway authority.
 */
public final class ApisixGatewayTrustVerifier implements GatewayHeaderFilter.GatewayTrustVerifier {
    private static final String CLIENT_AUTH = "1.3.6.1.5.5.7.3.2";
    private final X509Certificate ca;

    private ApisixGatewayTrustVerifier(X509Certificate ca) {
        this.ca = ca;
    }

    public static GatewayHeaderFilter.GatewayTrustVerifier fromDirectory(Path root) {
        if (root == null) {
            return FAIL_CLOSED;
        }
        try (var stream = Files.newInputStream(root.resolve("ca/ca.crt"))) {
            var certs = CertificateFactory.getInstance("X.509").generateCertificates(stream);
            if (certs.size() != 1 || !(certs.iterator().next() instanceof X509Certificate anchor)
                    || anchor.getBasicConstraints() < 0 || anchor.getKeyUsage() == null || !anchor.getKeyUsage()[5]) {
                return FAIL_CLOSED;
            }
            anchor.checkValidity();
            anchor.verify(anchor.getPublicKey());
            return new ApisixGatewayTrustVerifier(anchor);
        } catch (IOException | GeneralSecurityException | RuntimeException ex) {
            return FAIL_CLOSED;
        }
    }

    @Override
    public boolean isTrusted(HttpServletRequest request) {
        if (!request.isSecure() || !(request.getAttribute("jakarta.servlet.request.X509Certificate")
                instanceof X509Certificate[] chain) || chain.length == 0 || chain[0] == null) {
            return false;
        }
        try {
            X509Certificate leaf = chain[0];
            ca.checkValidity();
            leaf.checkValidity();
            if (leaf.getBasicConstraints() != -1 || !leaf.getIssuerX500Principal().equals(ca.getSubjectX500Principal())
                    || leaf.hasUnsupportedCriticalExtension()
                    || leaf.getKeyUsage() == null || !leaf.getKeyUsage()[0]
                    || leaf.getExtendedKeyUsage() == null || !leaf.getExtendedKeyUsage().contains(CLIENT_AUTH)) {
                return false;
            }
            leaf.verify(ca.getPublicKey());
            var names = leaf.getSubjectAlternativeNames();
            return names != null && names.stream().anyMatch(name -> name.equals(List.of(2, "apisix")));
        } catch (GeneralSecurityException | RuntimeException ex) {
            return false;
        }
    }
}
