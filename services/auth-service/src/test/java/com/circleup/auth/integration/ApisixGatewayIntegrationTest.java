package com.circleup.auth.integration;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.io.BufferedInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.net.http.WebSocket;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.attribute.PosixFilePermissions;
import java.security.KeyFactory;
import java.security.KeyStore;
import java.security.MessageDigest;
import java.security.PrivateKey;
import java.security.cert.Certificate;
import java.security.cert.CertificateFactory;
import java.security.spec.PKCS8EncodedKeySpec;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CompletionStage;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import javax.net.ssl.KeyManagerFactory;
import javax.net.ssl.SSLContext;
import javax.net.ssl.SSLServerSocket;
import javax.net.ssl.SSLSocket;
import javax.net.ssl.TrustManagerFactory;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.api.io.TempDir;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.testcontainers.containers.BindMode;
import org.testcontainers.containers.GenericContainer;
import org.testcontainers.containers.output.Slf4jLogConsumer;
import org.testcontainers.containers.wait.strategy.Wait;
import org.testcontainers.utility.DockerImageName;

/**
 * Live Docker integration test for CircleUp's Apache APISIX gateway (Task C-07).
 *
 * <p>Generates real C-01 certificates via {@code infra/certs/generate-certs.sh}, starts 7 TLS-enabled
 * service endpoints using each service's own C-01 certificate and key, launches {@code apache/apisix:3.9.1-debian}
 * with the repository's real {@code config.yaml}, {@code apisix.yaml}, and {@code docker-entrypoint.sh},
 * and verifies TLS termination, HTTP->HTTPS redirect, routing to all 7 services, forward-auth,
 * spoofed header stripping, admin RBAC, CORS preflight, and WebSocket upgrades.
 */
@ExtendWith(DockerRequiredInCiCondition.class)
class ApisixGatewayIntegrationTest {

    private static final Logger log = LoggerFactory.getLogger(ApisixGatewayIntegrationTest.class);
    private static final String VALID_USER_TOKEN = "valid-user-token";
    private static final String VALID_ADMIN_TOKEN = "valid-admin-token";
    private static final String REVOKED_TOKEN = "revoked-token";
    private static final String BLOCKED_TOKEN = "blocked-token";

    private static final String USER_ID = UUID.fromString("11111111-1111-4111-8111-111111111111").toString();
    private static final String ADMIN_ID = UUID.fromString("22222222-2222-4222-8222-222222222222").toString();

    @Test
    void exercisesLiveApisixTlsRoutingForwardAuthHeaderStrippingAdminRbacCorsAndWebSocket(
            @TempDir Path tempDir
    ) throws Exception {
        Path repoRoot = locateRepoRoot();
        Path certsDir = tempDir.resolve("certs");
        Files.createDirectories(certsDir);
        generateTestCertificates(repoRoot.resolve("infra/certs/generate-certs.sh"), certsDir);

        SSLContext clientTrustCaContext = buildClientTrustContext(certsDir.resolve("ca/ca.crt"));

        Map<String, Integer> servicePorts = Map.of(
                "auth-service", 8081,
                "call-service", 8082,
                "media-service", 8083,
                "events-service", 8084,
                "location-service", 8085,
                "expense-service", 8086,
                "group-service", 8087
        );

        List<MockTlsUpstream> upstreams = new ArrayList<>();
        try {
            for (var entry : servicePorts.entrySet()) {
                String serviceName = entry.getKey();
                int port = entry.getValue();
                SSLContext serverContext = buildServerSslContext(
                        certsDir.resolve(serviceName).resolve(serviceName + ".crt"),
                        certsDir.resolve(serviceName).resolve(serviceName + ".key"), certsDir.resolve("ca/ca.crt")
                );
                MockTlsUpstream server = new MockTlsUpstream(serviceName, port, serverContext);
                server.start();
                upstreams.add(server);
            }

            try (GenericContainer<?> apisix = new GenericContainer<>(DockerImageName.parse("apache/apisix:3.9.1-debian"))
                    .withExposedPorts(9080, 9443)
                    .withFileSystemBind(
                            repoRoot.resolve("infra/apisix/config.yaml").toAbsolutePath().toString(),
                            "/usr/local/apisix/conf/config.yaml",
                            BindMode.READ_ONLY
                    )
                    .withFileSystemBind(
                            repoRoot.resolve("infra/apisix/apisix.yaml").toAbsolutePath().toString(),
                            "/usr/local/apisix/conf/apisix.yaml",
                            BindMode.READ_ONLY
                    )
                    .withFileSystemBind(
                            repoRoot.resolve("infra/apisix/docker-entrypoint.sh").toAbsolutePath().toString(),
                            "/usr/local/apisix/conf/docker-entrypoint.sh",
                            BindMode.READ_ONLY
                    )
                    .withFileSystemBind(
                            certsDir.resolve("ca/ca.crt").toAbsolutePath().toString(),
                            "/etc/circleup/certs/ca/ca.crt",
                            BindMode.READ_ONLY
                    )
                    .withFileSystemBind(
                            certsDir.resolve("apisix/apisix.crt").toAbsolutePath().toString(),
                            "/etc/circleup/certs/apisix/apisix.crt",
                            BindMode.READ_ONLY
                    )
                    .withFileSystemBind(
                            certsDir.resolve("apisix/apisix.key").toAbsolutePath().toString(),
                            "/etc/circleup/certs/apisix/apisix.key",
                            BindMode.READ_ONLY
                    )
                    .withCreateContainerCmdModifier(cmd -> {
                        cmd.withEntrypoint("/bin/bash", "/usr/local/apisix/conf/docker-entrypoint.sh");
                        cmd.getHostConfig().withExtraHosts(
                                "auth-service:host-gateway",
                                "call-service:host-gateway",
                                "media-service:host-gateway",
                                "events-service:host-gateway",
                                "location-service:host-gateway",
                                "expense-service:host-gateway",
                                "group-service:host-gateway"
                        );
                    })
                    .withLogConsumer(new Slf4jLogConsumer(log).withPrefix("apisix"))
                    .waitingFor(
                            Wait.forHttp("/api/v1/auth/public-key")
                                    .forPort(9080)
                                    .forStatusCode(301)
                                    .withStartupTimeout(Duration.ofSeconds(60))
                    )) {

                apisix.start();

                int httpPort = apisix.getMappedPort(9080);
                int httpsPort = apisix.getMappedPort(9443);

                HttpClient plainClient = HttpClient.newBuilder()
                        .followRedirects(HttpClient.Redirect.NEVER)
                        .build();
                HttpClient tlsClient = HttpClient.newBuilder()
                        .sslContext(clientTrustCaContext)
                        .followRedirects(HttpClient.Redirect.NEVER)
                        .build();

                // 1. HTTP port 9080 redirects cleanly to HTTPS 9443 (301)
                HttpResponse<String> redirectRes = plainClient.send(
                        HttpRequest.newBuilder(URI.create("http://localhost:" + httpPort + "/api/v1/auth/public-key"))
                                .GET()
                                .build(),
                        HttpResponse.BodyHandlers.ofString()
                );
                assertThat(redirectRes.statusCode()).isEqualTo(301);
                assertThat(redirectRes.headers().firstValue("Location").orElse(""))
                        .startsWith("https://localhost:9443/api/v1/auth/public-key");

                // 2. External access to /api/v1/auth/verify is blocked (403)
                HttpResponse<String> externalVerify = tlsClient.send(
                        HttpRequest.newBuilder(URI.create("https://localhost:" + httpsPort + "/api/v1/auth/verify"))
                                .header("Authorization", "Bearer " + VALID_USER_TOKEN)
                                .GET()
                                .build(),
                        HttpResponse.BodyHandlers.ofString()
                );
                assertThat(externalVerify.statusCode()).isEqualTo(403);

                // 3. Public Auth endpoint routes over TLS without token
                HttpResponse<String> pubKeyRes = tlsClient.send(
                        HttpRequest.newBuilder(URI.create("https://localhost:" + httpsPort + "/api/v1/auth/public-key"))
                                .GET()
                                .build(),
                        HttpResponse.BodyHandlers.ofString()
                );
                assertThat(pubKeyRes.statusCode()).isEqualTo(200);
                assertThat(pubKeyRes.body()).contains("\"service\":\"auth-service\"");

                // 4. Spoofed X-User-* headers without token cannot bypass forward-auth (401)
                HttpResponse<String> spoofRejected = tlsClient.send(
                        HttpRequest.newBuilder(URI.create("https://localhost:" + httpsPort + "/api/v1/location/settings"))
                                .header("X-User-Id", UUID.randomUUID().toString())
                                .header("X-User-Role", "ADMIN")
                                .header("X-User-Region", "fake-region")
                                .header("X-User-Org", "fake-org")
                                .GET()
                                .build(),
                        HttpResponse.BodyHandlers.ofString()
                );
                assertThat(spoofRejected.statusCode()).isEqualTo(401);

                // 5. Revoked (401) & Blocked (403) tokens rejected via forward-auth
                HttpResponse<String> revokedRes = tlsClient.send(
                        HttpRequest.newBuilder(URI.create("https://localhost:" + httpsPort + "/api/v1/location/settings"))
                                .header("Authorization", "Bearer " + REVOKED_TOKEN)
                                .GET()
                                .build(),
                        HttpResponse.BodyHandlers.ofString()
                );
                assertThat(revokedRes.statusCode()).isEqualTo(401);

                HttpResponse<String> blockedRes = tlsClient.send(
                        HttpRequest.newBuilder(URI.create("https://localhost:" + httpsPort + "/api/v1/location/settings"))
                                .header("Authorization", "Bearer " + BLOCKED_TOKEN)
                                .GET()
                                .build(),
                        HttpResponse.BodyHandlers.ofString()
                );
                assertThat(blockedRes.statusCode()).isEqualTo(403);

                // 6. All 7 microservices receive verified X-User-* headers and NEVER spoofed headers
                Map<String, String> routeToExpectedService = new LinkedHashMap<>();
                routeToExpectedService.put("/api/v1/auth/rules/effective", "auth-service");
                routeToExpectedService.put("/api/v1/groups/grp-1/calls", "call-service");
                routeToExpectedService.put("/api/v1/groups/grp-1/albums", "media-service");
                routeToExpectedService.put("/api/v1/groups/grp-1/events", "events-service");
                routeToExpectedService.put("/api/v1/groups/grp-1/location/live", "location-service");
                routeToExpectedService.put("/api/v1/groups/grp-1/expenses", "expense-service");
                routeToExpectedService.put("/api/v1/groups/grp-1", "group-service");

                for (var route : routeToExpectedService.entrySet()) {
                    HttpResponse<String> res = tlsClient.send(
                            HttpRequest.newBuilder(URI.create("https://localhost:" + httpsPort + route.getKey()))
                                    .header("Authorization", "Bearer " + VALID_USER_TOKEN)
                                    .header("X-User-Id", "spoofed-id")
                                    .header("X-User-Role", "ADMIN")
                                    .header("X-User-Region", "spoofed-region")
                                    .header("X-User-Org", "spoofed-org")
                                    .header("X-User-Created-At", "2000-01-01T00:00:00Z")
                                    .GET()
                                    .build(),
                            HttpResponse.BodyHandlers.ofString()
                    );
                    assertThat(res.statusCode())
                            .as("Route %s should return 200 via %s", route.getKey(), route.getValue())
                            .isEqualTo(200);
                    assertThat(res.body()).contains("\"service\":\"" + route.getValue() + "\"");
                    assertThat(res.body()).contains("\"xUserId\":\"" + USER_ID + "\"");
                    assertThat(res.body()).contains("\"xUserRole\":\"USER\"");
                    assertThat(res.body()).contains("\"xUserRegion\":\"in-south\"");
                    assertThat(res.body()).contains("\"xUserOrg\":\"org-demo\"");
                    assertThat(res.body()).doesNotContain("spoofed-");
                }

                // 7. Admin route denies USER role (403) and permits ADMIN role (200)
                HttpResponse<String> adminDenied = tlsClient.send(
                        HttpRequest.newBuilder(URI.create("https://localhost:" + httpsPort + "/api/v1/admin/auth/rules"))
                                .header("Authorization", "Bearer " + VALID_USER_TOKEN)
                                .header("X-User-Role", "ADMIN")
                                .GET()
                                .build(),
                        HttpResponse.BodyHandlers.ofString()
                );
                assertThat(adminDenied.statusCode()).isEqualTo(403);

                HttpResponse<String> adminAllowed = tlsClient.send(
                        HttpRequest.newBuilder(URI.create("https://localhost:" + httpsPort + "/api/v1/admin/auth/rules"))
                                .header("Authorization", "Bearer " + VALID_ADMIN_TOKEN)
                                .GET()
                                .build(),
                        HttpResponse.BodyHandlers.ofString()
                );
                assertThat(adminAllowed.statusCode()).isEqualTo(200);
                assertThat(adminAllowed.body()).contains("\"xUserId\":\"" + ADMIN_ID + "\"");
                assertThat(adminAllowed.body()).contains("\"xUserRole\":\"ADMIN\"");

                // 8. CORS preflight succeeds cleanly
                HttpResponse<String> corsRes = tlsClient.send(
                        HttpRequest.newBuilder(URI.create("https://localhost:" + httpsPort + "/api/v1/location/settings"))
                                .method("OPTIONS", HttpRequest.BodyPublishers.noBody())
                                .header("Origin", "http://localhost:5173")
                                .header("Access-Control-Request-Method", "GET")
                                .header("Access-Control-Request-Headers", "Authorization,Content-Type")
                                .build(),
                        HttpResponse.BodyHandlers.ofString()
                );
                assertThat(corsRes.statusCode()).isIn(200, 204);
                assertThat(corsRes.headers().firstValue("Access-Control-Allow-Origin"))
                        .contains("http://localhost:5173");
                assertThat(corsRes.headers().firstValue("Access-Control-Allow-Credentials"))
                        .contains("true");

                // 9. WebSocket upgrade succeeds with verified token and echoes frame; unauthenticated WS fails
                CompletableFuture<String> wsReceived = new CompletableFuture<>();
                WebSocket ws = tlsClient.newWebSocketBuilder()
                        .subprotocols("bearer", VALID_USER_TOKEN)
                        .buildAsync(URI.create("wss://localhost:" + httpsPort + "/ws/location"), new WebSocket.Listener() {
                            @Override
                            public CompletionStage<?> onText(WebSocket webSocket, CharSequence data, boolean last) {
                                wsReceived.complete(data.toString());
                                webSocket.request(1);
                                return null;
                            }
                        })
                        .get(15, TimeUnit.SECONDS);
                ws.sendText("ping-location", true).get(10, TimeUnit.SECONDS);
                String echoed = wsReceived.get(10, TimeUnit.SECONDS);
                assertThat(echoed).contains("location-service").contains(USER_ID);
                ws.sendClose(WebSocket.NORMAL_CLOSURE, "done").get(10, TimeUnit.SECONDS);

                assertThatThrownBy(() -> tlsClient.newWebSocketBuilder()
                        .buildAsync(URI.create("wss://localhost:" + httpsPort + "/ws/location"), new WebSocket.Listener() {})
                        .get(10, TimeUnit.SECONDS))
                        .isInstanceOf(Exception.class);
            }
        } finally {
            for (MockTlsUpstream upstream : upstreams) {
                upstream.close();
            }
        }
    }

    private static Path locateRepoRoot() {
        Path current = Path.of("").toAbsolutePath();
        while (current != null) {
            if (Files.exists(current.resolve("infra/apisix/apisix.yaml"))) {
                return current;
            }
            current = current.getParent();
        }
        throw new IllegalStateException("Could not locate repository root containing infra/apisix/apisix.yaml");
    }

    private static void generateTestCertificates(Path sourceScript, Path targetDir) throws Exception {
        Path copiedScript = targetDir.resolve("generate-certs.sh");
        Files.copy(sourceScript, copiedScript);
        try {
            Files.setPosixFilePermissions(copiedScript, PosixFilePermissions.fromString("rwxr-xr-x"));
        } catch (UnsupportedOperationException ignored) {
            // Non-POSIX filesystem fallback
        }

        String bashExecutable = resolveBashExecutable();
        ProcessBuilder pb = new ProcessBuilder(bashExecutable, copiedScript.toAbsolutePath().toString());
        pb.directory(targetDir.toFile());
        pb.environment().put("CERT_KEY_PERMS", "644");
        configureWindowsGitUsrBinOnPath(pb.environment());
        pb.redirectErrorStream(true);
        Process process = pb.start();
        String output = new String(process.getInputStream().readAllBytes(), StandardCharsets.UTF_8);
        int exit = process.waitFor();
        if (exit != 0) {
            throw new IllegalStateException("generate-certs.sh failed (" + exit + "): " + output);
        }
    }

    private static String resolveBashExecutable() {
        String osName = System.getProperty("os.name", "").toLowerCase(Locale.ROOT);
        if (!osName.contains("win")) {
            return "bash";
        }
        List<Path> candidates = List.of(
                Path.of("C:\\Program Files\\Git\\bin\\bash.exe"),
                Path.of("C:\\Program Files\\Git\\usr\\bin\\bash.exe"),
                Path.of("C:\\Program Files (x86)\\Git\\bin\\bash.exe")
        );
        return candidates.stream()
                .filter(Files::isExecutable)
                .map(Path::toString)
                .findFirst()
                .orElse("bash");
    }

    private static void configureWindowsGitUsrBinOnPath(Map<String, String> env) {
        String osName = System.getProperty("os.name", "").toLowerCase(Locale.ROOT);
        if (!osName.contains("win")) {
            return;
        }
        Path gitUsrBin = Path.of("C:\\Program Files\\Git\\usr\\bin");
        if (Files.isDirectory(gitUsrBin)) {
            String currentPath = env.getOrDefault("PATH", "");
            env.put("PATH", gitUsrBin + ";" + currentPath);
        }
    }

    private static SSLContext buildClientTrustContext(Path caCertPath) throws Exception {
        CertificateFactory cf = CertificateFactory.getInstance("X.509");
        Certificate caCert;
        try (InputStream is = Files.newInputStream(caCertPath)) {
            caCert = cf.generateCertificate(is);
        }
        KeyStore trustStore = KeyStore.getInstance(KeyStore.getDefaultType());
        trustStore.load(null, null);
        trustStore.setCertificateEntry("circleup-ca", caCert);

        TrustManagerFactory tmf = TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm());
        tmf.init(trustStore);
        SSLContext ctx = SSLContext.getInstance("TLS");
        ctx.init(null, tmf.getTrustManagers(), null);
        return ctx;
    }

    private static SSLContext buildServerSslContext(Path certPath, Path keyPath, Path caCertPath) throws Exception {
        CertificateFactory cf = CertificateFactory.getInstance("X.509");
        List<Certificate> chain;
        try (InputStream is = Files.newInputStream(certPath)) {
            chain = new ArrayList<>(cf.generateCertificates(is));
        }

        String pem = Files.readString(keyPath, StandardCharsets.UTF_8)
                .replace("-----BEGIN PRIVATE KEY-----", "")
                .replace("-----END PRIVATE KEY-----", "")
                .replaceAll("\\s+", "");
        byte[] keyBytes = Base64.getDecoder().decode(pem);
        PrivateKey privateKey = KeyFactory.getInstance("RSA").generatePrivate(new PKCS8EncodedKeySpec(keyBytes));

        KeyStore keyStore = KeyStore.getInstance("PKCS12");
        keyStore.load(null, null);
        keyStore.setKeyEntry("server", privateKey, new char[0], chain.toArray(Certificate[]::new));

        KeyManagerFactory kmf = KeyManagerFactory.getInstance(KeyManagerFactory.getDefaultAlgorithm());
        kmf.init(keyStore, new char[0]);
        SSLContext ctx = SSLContext.getInstance("TLS");
        KeyStore trust = KeyStore.getInstance("PKCS12");
        trust.load(null, null);
        try (var in = Files.newInputStream(caCertPath)) {
            trust.setCertificateEntry("ca", cf.generateCertificate(in));
        }
        var tmf = TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm());
        tmf.init(trust);
        ctx.init(kmf.getKeyManagers(), tmf.getTrustManagers(), null);
        return ctx;
    }

    /**
     * Minimal TLS HTTP/1.1 + WebSocket server bound per service port to validate live APISIX
     * upstream TLS verification, forward-auth headers, and WebSocket upgrades end-to-end.
     */
    private static final class MockTlsUpstream implements AutoCloseable {

        private final String serviceName;
        private final int port;
        private final SSLContext sslContext;
        private final ExecutorService executor = Executors.newCachedThreadPool();
        private volatile boolean running;
        private ServerSocket serverSocket;

        MockTlsUpstream(String serviceName, int port, SSLContext sslContext) {
            this.serviceName = serviceName;
            this.port = port;
            this.sslContext = sslContext;
        }

        void start() throws IOException {
            SSLServerSocket ss = (SSLServerSocket) sslContext.getServerSocketFactory()
                    .createServerSocket(port, 50, InetAddress.getByName("0.0.0.0"));
            ss.setWantClientAuth(true);
            ss.setReuseAddress(true);
            this.serverSocket = ss;
            this.running = true;
            executor.submit(() -> {
                while (running) {
                    try {
                        SSLSocket socket = (SSLSocket) serverSocket.accept();
                        executor.submit(() -> handleConnection(socket));
                    } catch (IOException ex) {
                        if (running) {
                            // Continue accepting unless closed
                        }
                    }
                }
            });
        }

        private void handleConnection(SSLSocket socket) {
            try (socket) {
                socket.startHandshake();
                BufferedInputStream in = new BufferedInputStream(socket.getInputStream());
                OutputStream out = socket.getOutputStream();

                String requestBlock = readHeaders(in);
                if (requestBlock == null) {
                    return;
                }
                String[] lines = requestBlock.split("\r\n");
                String[] requestLine = lines[0].split(" ");
                String method = requestLine[0];
                String path = requestLine.length > 1 ? requestLine[1] : "/";

                // The Lua forward-auth subrequest has its own TLS client. Normal proxies must present APISIX.
                if (!("auth-service".equals(serviceName) && path.startsWith("/api/v1/auth/verify"))) {
                    var leaf = (java.security.cert.X509Certificate) socket.getSession().getPeerCertificates()[0];
                    if (!leaf.getSubjectAlternativeNames().contains(List.of(2, "apisix"))) {
                        throw new IOException("Expected APISIX TLS peer");
                    }
                }
                Map<String, String> headers = new LinkedHashMap<>();
                for (int i = 1; i < lines.length; i++) {
                    int idx = lines[i].indexOf(':');
                    if (idx > 0) {
                        headers.put(
                                lines[i].substring(0, idx).trim().toLowerCase(Locale.ROOT),
                                lines[i].substring(idx + 1).trim()
                        );
                    }
                }

                if (headers.containsKey("x-user-created-at")) {
                    throw new IOException("Unexpected client identity header");
                }
                if ("websocket".equalsIgnoreCase(headers.get("upgrade"))) {
                    handleWebSocket(in, out, headers);
                    return;
                }

                if ("auth-service".equals(serviceName) && path.startsWith("/api/v1/auth/verify")) {
                    writeVerifyResponse(out, headers);
                    return;
                }

                String json = "{"
                        + "\"service\":\"" + serviceName + "\","
                        + "\"method\":\"" + method + "\","
                        + "\"path\":\"" + escapeJson(path) + "\","
                        + "\"xUserId\":\"" + escapeJson(headers.getOrDefault("x-user-id", "")) + "\","
                        + "\"xUserRole\":\"" + escapeJson(headers.getOrDefault("x-user-role", "")) + "\","
                        + "\"xUserRegion\":\"" + escapeJson(headers.getOrDefault("x-user-region", "")) + "\","
                        + "\"xUserOrg\":\"" + escapeJson(headers.getOrDefault("x-user-org", "")) + "\""
                        + "}";
                writeHttpJson(out, 200, "OK", Map.of(), json);
            } catch (Exception ignored) {
                // Socket closed by client/gateway
            }
        }

        private void writeVerifyResponse(OutputStream out, Map<String, String> headers) throws IOException {
            String token = extractToken(headers);
            if (VALID_USER_TOKEN.equals(token)) {
                writeHttp(out, 200, "OK", Map.of(
                        "X-User-Id", USER_ID,
                        "X-User-Role", "USER",
                        "X-User-Region", "in-south",
                        "X-User-Org", "org-demo"
                ), "");
                return;
            }
            if (VALID_ADMIN_TOKEN.equals(token)) {
                writeHttp(out, 200, "OK", Map.of(
                        "X-User-Id", ADMIN_ID,
                        "X-User-Role", "ADMIN",
                        "X-User-Region", "in-south"
                ), "");
                return;
            }
            if (BLOCKED_TOKEN.equals(token)) {
                writeHttpJson(out, 403, "Forbidden", Map.of(),
                        "{\"error\":\"ACCOUNT_BLOCKED\",\"message\":\"Account is blocked\"}");
                return;
            }
            if (REVOKED_TOKEN.equals(token)) {
                writeHttpJson(out, 401, "Unauthorized", Map.of("WWW-Authenticate", "Bearer"),
                        "{\"error\":\"TOKEN_REVOKED\",\"message\":\"Access token has been revoked\"}");
                return;
            }
            writeHttpJson(out, 401, "Unauthorized", Map.of("WWW-Authenticate", "Bearer"),
                    "{\"error\":\"INVALID_TOKEN\",\"message\":\"Missing or invalid token\"}");
        }

        private void handleWebSocket(InputStream in, OutputStream out, Map<String, String> headers) throws Exception {
            String key = headers.get("sec-websocket-key");
            byte[] sha1 = MessageDigest.getInstance("SHA-1")
                    .digest((key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").getBytes(StandardCharsets.UTF_8));
            String accept = Base64.getEncoder().encodeToString(sha1);
            StringBuilder resp = new StringBuilder();
            resp.append("HTTP/1.1 101 Switching Protocols\r\n");
            resp.append("Upgrade: websocket\r\n");
            resp.append("Connection: Upgrade\r\n");
            resp.append("Sec-WebSocket-Accept: ").append(accept).append("\r\n");
            if (headers.containsKey("sec-websocket-protocol")) {
                resp.append("Sec-WebSocket-Protocol: bearer\r\n");
            }
            resp.append("\r\n");
            out.write(resp.toString().getBytes(StandardCharsets.US_ASCII));
            out.flush();

            // Read one masked client text frame and echo payload + verified user identity
            int b1 = in.read();
            int b2 = in.read();
            if (b1 < 0 || b2 < 0) {
                return;
            }
            int len = b2 & 0x7F;
            byte[] mask = in.readNBytes(4);
            byte[] masked = in.readNBytes(len);
            byte[] plain = new byte[len];
            for (int i = 0; i < len; i++) {
                plain[i] = (byte) (masked[i] ^ mask[i % 4]);
            }
            String reply = serviceName + ":" + new String(plain, StandardCharsets.UTF_8)
                    + ":" + headers.getOrDefault("x-user-id", "");
            byte[] replyBytes = reply.getBytes(StandardCharsets.UTF_8);
            out.write(0x81);
            out.write(replyBytes.length);
            out.write(replyBytes);
            out.flush();
            // Wait briefly for close frame
            in.readNBytes(2);
        }

        private static String extractToken(Map<String, String> headers) {
            String auth = headers.get("authorization");
            if (auth != null && auth.regionMatches(true, 0, "Bearer ", 0, 7)) {
                return auth.substring(7).trim();
            }
            String wsProto = headers.get("sec-websocket-protocol");
            if (wsProto != null) {
                for (String part : wsProto.split(",")) {
                    String trimmed = part.trim();
                    if (!trimmed.isEmpty() && !"bearer".equalsIgnoreCase(trimmed)) {
                        return trimmed.startsWith("bearer.") ? trimmed.substring(7) : trimmed;
                    }
                }
            }
            return null;
        }

        private static String readHeaders(InputStream in) throws IOException {
            byte[] buf = new byte[8192];
            int len = 0;
            while (len < buf.length) {
                int b = in.read();
                if (b < 0) {
                    return len == 0 ? null : new String(buf, 0, len, StandardCharsets.US_ASCII);
                }
                buf[len++] = (byte) b;
                if (len >= 4
                        && buf[len - 4] == '\r'
                        && buf[len - 3] == '\n'
                        && buf[len - 2] == '\r'
                        && buf[len - 1] == '\n') {
                    return new String(buf, 0, len - 4, StandardCharsets.US_ASCII);
                }
            }
            return null;
        }

        private static void writeHttpJson(
                OutputStream out, int status, String reason, Map<String, String> extraHeaders, String body
        ) throws IOException {
            Map<String, String> headers = new LinkedHashMap<>(extraHeaders);
            headers.put("Content-Type", "application/json");
            writeHttp(out, status, reason, headers, body);
        }

        private static void writeHttp(
                OutputStream out, int status, String reason, Map<String, String> extraHeaders, String body
        ) throws IOException {
            byte[] bodyBytes = body.getBytes(StandardCharsets.UTF_8);
            StringBuilder sb = new StringBuilder();
            sb.append("HTTP/1.1 ").append(status).append(' ').append(reason).append("\r\n");
            sb.append("Content-Length: ").append(bodyBytes.length).append("\r\n");
            sb.append("Connection: close\r\n");
            for (var entry : extraHeaders.entrySet()) {
                sb.append(entry.getKey()).append(": ").append(entry.getValue()).append("\r\n");
            }
            sb.append("\r\n");
            out.write(sb.toString().getBytes(StandardCharsets.US_ASCII));
            if (bodyBytes.length > 0) {
                out.write(bodyBytes);
            }
            out.flush();
        }

        private static String escapeJson(String value) {
            return value.replace("\\", "\\\\").replace("\"", "\\\"");
        }

        @Override
        public void close() {
            running = false;
            if (serverSocket != null) {
                try {
                    serverSocket.close();
                } catch (IOException ignored) {
                    // Best-effort close
                }
            }
            executor.shutdownNow();
        }
    }
}
