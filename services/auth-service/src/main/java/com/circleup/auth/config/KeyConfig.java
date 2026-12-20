package com.circleup.auth.config;

import com.nimbusds.jose.JWSAlgorithm;
import com.nimbusds.jose.jwk.JWKSet;
import com.nimbusds.jose.jwk.KeyUse;
import com.nimbusds.jose.jwk.RSAKey;
import com.nimbusds.jose.jwk.source.ImmutableJWKSet;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.KeyFactory;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.NoSuchAlgorithmException;
import java.security.PrivateKey;
import java.security.PublicKey;
import java.security.SecureRandom;
import java.security.interfaces.RSAPrivateCrtKey;
import java.security.interfaces.RSAPrivateKey;
import java.security.interfaces.RSAPublicKey;
import java.security.spec.InvalidKeySpecException;
import java.security.spec.PKCS8EncodedKeySpec;
import java.security.spec.RSAPublicKeySpec;
import java.security.spec.X509EncodedKeySpec;
import java.util.Base64;
import java.util.Map;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.security.oauth2.jose.jws.SignatureAlgorithm;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.security.oauth2.jwt.JwtEncoder;
import org.springframework.security.oauth2.jwt.NimbusJwtDecoder;
import org.springframework.security.oauth2.jwt.NimbusJwtEncoder;

/**
 * Configures BCrypt password hashing and RS256 RSA key loading/signing/verification beans.
 * Rejects unconfigured private keys unless {@code allow-ephemeral-key-generation=true} is
 * explicitly enabled for local/test profiles.
 */
@Configuration
@EnableConfigurationProperties(JwtProperties.class)
public class KeyConfig {

    private static final Logger log = LoggerFactory.getLogger(KeyConfig.class);
    private static final int MIN_RSA_KEY_BITS = 2048;

    @Bean
    public PasswordEncoder passwordEncoder() {
        return new BCryptPasswordEncoder();
    }

    @Bean
    public SecureRandom authSecureRandom() {
        return new SecureRandom();
    }

    @Bean
    public RSAKey rsaSigningJwk(JwtProperties properties) {
        KeyPair keyPair = loadOrGenerateKeyPair(properties);
        RSAPublicKey publicKey = (RSAPublicKey) keyPair.getPublic();
        RSAPrivateKey privateKey = (RSAPrivateKey) keyPair.getPrivate();

        return new RSAKey.Builder(publicKey)
                .privateKey(privateKey)
                .keyID(properties.keyId())
                .algorithm(JWSAlgorithm.RS256)
                .keyUse(KeyUse.SIGNATURE)
                .build();
    }

    @Bean
    public JwtEncoder jwtEncoder(RSAKey rsaSigningJwk) {
        return new NimbusJwtEncoder(new ImmutableJWKSet<>(new JWKSet(rsaSigningJwk)));
    }

    @Bean
    public JwtDecoder jwtDecoder(RSAKey rsaSigningJwk) {
        try {
            return NimbusJwtDecoder.withPublicKey(rsaSigningJwk.toRSAPublicKey())
                    .signatureAlgorithm(SignatureAlgorithm.RS256)
                    .build();
        } catch (Exception ex) {
            throw new IllegalStateException("Failed to initialize RS256 JwtDecoder", ex);
        }
    }

    @Bean
    public PublicJwtKeyMaterial publicJwtKeyMaterial(RSAKey rsaSigningJwk, JwtProperties properties) {
        try {
            RSAPublicKey publicKey = rsaSigningJwk.toRSAPublicKey();
            String pem = formatPublicKeyPem(publicKey);
            Map<String, Object> publicJwk = rsaSigningJwk.toPublicJWK().toJSONObject();
            return new PublicJwtKeyMaterial("RS256", properties.keyId(), pem, publicJwk);
        } catch (Exception ex) {
            throw new IllegalStateException("Failed to export public RSA key material", ex);
        }
    }

    static KeyPair loadOrGenerateKeyPair(JwtProperties properties) {
        boolean hasInlinePrivate = hasText(properties.privateKeyPem());
        boolean hasPathPrivate = hasText(properties.privateKeyPath());

        if (hasInlinePrivate && hasPathPrivate) {
            throw new IllegalStateException(
                    "Configure either circleup.auth.jwt.private-key-pem or private-key-path, not both"
            );
        }

        if (!hasInlinePrivate && !hasPathPrivate) {
            if (!properties.allowEphemeralKeyGeneration()) {
                throw new IllegalStateException(
                        "RSA private key is required (set AUTH_JWT_PRIVATE_KEY_PEM or AUTH_JWT_PRIVATE_KEY_PATH)"
                );
            }
            log.warn("No AUTH_JWT_PRIVATE_KEY_* configured; generating ephemeral in-memory RSA-2048 keypair");
            return generateEphemeralRsaKeyPair();
        }

        String privatePem = hasInlinePrivate
                ? normalizeInlinePem(properties.privateKeyPem())
                : readPemFile(properties.privateKeyPath(), "private-key-path");
        RSAPrivateKey privateKey = parsePkcs8PrivateKey(privatePem);
        if (privateKey.getModulus().bitLength() < MIN_RSA_KEY_BITS) {
            throw new IllegalStateException("RSA private key must be at least 2048 bits");
        }

        RSAPublicKey publicKey = resolveAndVerifyPublicKey(properties, privateKey);
        return new KeyPair(publicKey, privateKey);
    }

    private static RSAPublicKey resolveAndVerifyPublicKey(
            JwtProperties properties,
            RSAPrivateKey privateKey
    ) {
        boolean hasInlinePublic = hasText(properties.publicKeyPem());
        boolean hasPathPublic = hasText(properties.publicKeyPath());
        if (hasInlinePublic && hasPathPublic) {
            throw new IllegalStateException(
                    "Configure either circleup.auth.jwt.public-key-pem or public-key-path, not both"
            );
        }

        RSAPublicKey explicitPublic = null;
        if (hasInlinePublic) {
            explicitPublic = parseX509PublicKey(normalizeInlinePem(properties.publicKeyPem()));
        } else if (hasPathPublic) {
            explicitPublic = parseX509PublicKey(readPemFile(properties.publicKeyPath(), "public-key-path"));
        }

        RSAPublicKey derivedPublic = derivePublicKeyIfPossible(privateKey);
        if (explicitPublic != null) {
            if (!explicitPublic.getModulus().equals(privateKey.getModulus())) {
                throw new IllegalStateException("Configured RSA public key does not match the private key");
            }
            return explicitPublic;
        }
        if (derivedPublic != null) {
            return derivedPublic;
        }
        throw new IllegalStateException("Unable to derive RSA public key; configure AUTH_JWT_PUBLIC_KEY_*");
    }

    private static RSAPublicKey derivePublicKeyIfPossible(RSAPrivateKey privateKey) {
        if (privateKey instanceof RSAPrivateCrtKey crtKey) {
            try {
                KeyFactory factory = KeyFactory.getInstance("RSA");
                PublicKey generated = factory.generatePublic(
                        new RSAPublicKeySpec(crtKey.getModulus(), crtKey.getPublicExponent())
                );
                return (RSAPublicKey) generated;
            } catch (NoSuchAlgorithmException | InvalidKeySpecException ex) {
                throw new IllegalStateException("Failed to derive RSA public key from private key", ex);
            }
        }
        return null;
    }

    private static KeyPair generateEphemeralRsaKeyPair() {
        try {
            KeyPairGenerator generator = KeyPairGenerator.getInstance("RSA");
            generator.initialize(MIN_RSA_KEY_BITS);
            return generator.generateKeyPair();
        } catch (NoSuchAlgorithmException ex) {
            throw new IllegalStateException("RSA KeyPairGenerator unavailable", ex);
        }
    }

    private static RSAPrivateKey parsePkcs8PrivateKey(String pem) {
        byte[] der = decodePemSection(pem, "PRIVATE KEY");
        try {
            KeyFactory factory = KeyFactory.getInstance("RSA");
            PrivateKey key = factory.generatePrivate(new PKCS8EncodedKeySpec(der));
            if (!(key instanceof RSAPrivateKey rsaPrivateKey)) {
                throw new IllegalStateException("Configured private key is not an RSA key");
            }
            return rsaPrivateKey;
        } catch (NoSuchAlgorithmException | InvalidKeySpecException ex) {
            throw new IllegalStateException("Failed to parse PKCS#8 RSA private key", ex);
        }
    }

    private static RSAPublicKey parseX509PublicKey(String pem) {
        byte[] der = decodePemSection(pem, "PUBLIC KEY");
        try {
            KeyFactory factory = KeyFactory.getInstance("RSA");
            PublicKey key = factory.generatePublic(new X509EncodedKeySpec(der));
            if (!(key instanceof RSAPublicKey rsaPublicKey)) {
                throw new IllegalStateException("Configured public key is not an RSA key");
            }
            return rsaPublicKey;
        } catch (NoSuchAlgorithmException | InvalidKeySpecException ex) {
            throw new IllegalStateException("Failed to parse X.509 RSA public key", ex);
        }
    }

    private static byte[] decodePemSection(String pem, String label) {
        String beginMarker = "-----BEGIN " + label + "-----";
        String endMarker = "-----END " + label + "-----";
        if (!pem.contains(beginMarker) || !pem.contains(endMarker)) {
            throw new IllegalStateException("Invalid PEM format; expected " + beginMarker);
        }
        String base64 = pem
                .replace(beginMarker, "")
                .replace(endMarker, "")
                .replaceAll("\\s+", "");
        try {
            return Base64.getDecoder().decode(base64);
        } catch (IllegalArgumentException ex) {
            throw new IllegalStateException("Invalid base64 payload inside " + label + " PEM", ex);
        }
    }

    private static String readPemFile(String rawPath, String propertyName) {
        Path path = Path.of(rawPath.trim());
        try {
            return Files.readString(path);
        } catch (IOException ex) {
            throw new IllegalStateException("Failed to read " + propertyName + " at " + path, ex);
        }
    }

    private static String normalizeInlinePem(String pem) {
        return pem.replace("\\n", "\n").trim();
    }

    private static boolean hasText(String value) {
        return value != null && !value.isBlank();
    }

    static String formatPublicKeyPem(RSAPublicKey publicKey) {
        String base64 = Base64.getMimeEncoder(64, new byte[]{'\n'}).encodeToString(publicKey.getEncoded());
        return "-----BEGIN PUBLIC KEY-----\n" + base64 + "\n-----END PUBLIC KEY-----";
    }

    /**
     * Public-only RSA key descriptor exposed by {@code GET /api/v1/auth/public-key}.
     */
    public record PublicJwtKeyMaterial(
            String algorithm,
            String keyId,
            String publicKeyPem,
            Map<String, Object> publicJwk
    ) {
    }
}

