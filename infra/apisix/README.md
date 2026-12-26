# CircleUp Apache APISIX Gateway (`infra/apisix`, Task C-07)

Apache APISIX (`3.9.1-debian`) terminates external HTTPS traffic on **`https://localhost:9443`** and routes all `/api/v1/...` and `/ws/...` requests to CircleUp's seven microservices over HTTPS inside `circleup-net`.

---

## Files & Responsibilities

| File | Purpose |
|---|---|
| [`config.yaml`](config.yaml) | APISIX 3.9.1 data-plane YAML config: HTTPS port `9443` (TLSv1.2/TLSv1.3, HTTP/2), HTTP redirect listener `9080`, CA trust store `/etc/circleup/certs/ca/ca.crt`, `plugin_attr.redirect.https_port: 9443`. |
| [`routes/`](routes/) | Per-service route & HTTPS upstream definitions (`auth.yaml`, `call.yaml`, `media.yaml`, `events.yaml`, `location.yaml`, `expense.yaml`, `group.yaml`). |
| [`apisix.yaml`](apisix.yaml) | Assembled standalone APISIX config (`ssls`, `global_rules`, all `upstreams`, all `routes`, `#END`), referencing space-free `${{CIRCLEUP_GATEWAY_CERT_BODY}}` / `${{CIRCLEUP_GATEWAY_KEY_BODY}}` env vars with zero committed private keys. |
| [`build-apisix-yaml.py`](build-apisix-yaml.py) | Deterministic generator & `--check` validator keeping `apisix.yaml` synchronized with `routes/*.yaml`. |
| [`docker-entrypoint.sh`](docker-entrypoint.sh) | Container entrypoint loading C-01 PEM cert/key from `/etc/circleup/certs/apisix/` into space-free `CIRCLEUP_GATEWAY_*` env vars before launching APISIX. |

---

## Security & Request Flow

1. **HTTPS Termination & HTTP Upgrade:** Clients connect to `https://localhost:9443` (port `9080` returns `301` redirect to `https://$host:9443`).
2. **Untrusted Header Stripping (`global_rules`, `serverless-pre-function` priority `10000`):** Removes every inbound `X-User-*` field, including `X-User-Id`, `X-User-Role`, `X-User-Region`, and `X-User-Org` headers before `cors`, `forward-auth`, or upstream routing.
3. **CORS (`global_rules`, `cors` priority `4000`):** Allows `localhost` / `127.0.0.1` / LAN Vite dev origins with `Authorization`, `Content-Type`, `Idempotency-Key`, and `Sec-WebSocket-Protocol` headers and `allow_credential: true`.
4. **External Verification Blocking (`priority: 200`):** External requests to `/api/v1/auth/verify` are immediately rejected with `403`.
5. **Public Auth Routes:** `POST /api/v1/auth/register`, `POST /api/v1/auth/login`, `POST /api/v1/auth/refresh`, `POST /api/v1/auth/password/forgot`, `POST /api/v1/auth/password/reset`, and `GET /api/v1/auth/public-key` route to `auth-service:8081` over HTTPS without `forward-auth`.
6. **Protected Routes & WebSockets (`forward-auth` priority `2002`):** Calls `https://auth-service:8081/api/v1/auth/verify` (`ssl_verify: true`). On `200`, injects verified `X-User-Id`, `X-User-Role`, `X-User-Region`, `X-User-Org` headers and proxies over HTTPS (`pass_host: node` with `proxy_ssl_verify on` against `ca.crt`). WebSocket routes (`/ws/location*`, `/ws/notifications*`) set `enable_websocket: true`.
7. **Admin Authorization (`serverless-post-function` priority `-2000`):** All `/api/v1/admin/**` routes run `forward-auth` first and then enforce `X-User-Role == ADMIN` at the gateway (`403` otherwise), complementing `SecurityConfigBase` in each service.

---

## Required Coordination & Dependencies

- Auth verifies JWTs at the internal verification endpoint. Its REST connector accepts anonymous TLS clients so that public routes and this independent Lua HTTPS request work. The plugin verifies the Auth server against C-01 and does not rely on Nginx proxy client credentials.
- For normal HTTPS and WebSocket upstreams Nginx presents the mounted APISIX leaf and key. Keep `pass_host: node`, SNI and server verification enabled. In 3.9.1 the proxy name comes from `$upstream_host`. Never use an inbound Host as the service identity.
- A service using `ApisixGatewayTrustVerifier` trusts identity headers only after the connector verifies possession of a client key and the verifier checks the actual TLS peer. The leaf must be signed directly by the configured CA, valid for digital signing and client authentication, and include exactly the DNS name `apisix` as a SAN. No CN or forwarded certificate field qualifies. Without verified identity, protected endpoints still require authentication.
- **Root `docker-compose.yml` (owned by Person A per `CODEOWNERS`):** Requires exposing `9443:9443`, mounting `apisix.yaml`, `docker-entrypoint.sh`, and read-only C-01 certs (`ca/ca.crt`, `apisix/apisix.crt`, `apisix/apisix.key`) under `/etc/circleup/certs`:
  ```yaml
  apisix:
    ports:
      - "${APISIX_HTTP_PORT:-9080}:9080"
      - "${APISIX_HTTPS_PORT:-9443}:9443"
    entrypoint: ["/bin/bash", "/usr/local/apisix/conf/docker-entrypoint.sh"]
    volumes:
      - ./infra/apisix/config.yaml:/usr/local/apisix/conf/config.yaml:ro
      - ./infra/apisix/apisix.yaml:/usr/local/apisix/conf/apisix.yaml:ro
      - ./infra/apisix/docker-entrypoint.sh:/usr/local/apisix/conf/docker-entrypoint.sh:ro
      - ./infra/certs/ca/ca.crt:/etc/circleup/certs/ca/ca.crt:ro
      - ./infra/certs/apisix/apisix.crt:/etc/circleup/certs/apisix/apisix.crt:ro
      - ./infra/certs/apisix/apisix.key:/etc/circleup/certs/apisix/apisix.key:ro
  ```

## CP1 rollout and owner dependencies (issue #115)

Only Auth opts in here. Keep other consumers fail-closed until their HTTPS connector and peer checks ship together.

1. Generate development certificates with `bash infra/certs/generate-certs.sh` and check with `--verify`. Keep the signing key offline from containers. Reserve DNS SAN `apisix` exclusively for the gateway. For routine expiration use `--renew-leaves` with the same CA and recreate containers so file mounts and TLS sessions refresh. A compromised gateway key requires immediate isolation and replacement of the trust anchor and all leaves. There is no online certificate revocation check.
2. Build Auth from the repository root with `docker build -f services/auth-service/Dockerfile -t circleup-auth:cp1 .`. Use BuildKit for the Dockerfile-specific context allowlist. Supply AUTH_DB_PASSWORD matching the provisioned role and inject AUTH_JWT_PRIVATE_KEY_PEM and AUTH_JWT_PUBLIC_KEY_PEM securely at runtime. Only a disposable test stack may set AUTH_JWT_ALLOW_EPHEMERAL_KEYS=true. Keep REST 8081 and mandatory gRPC 9081 internal. Set AUTH_RUNTIME_UID and AUTH_RUNTIME_GID to the non-root key owner's IDs when the bind mount preserves host mode 0600. Never make the private key world-readable.
3. Person A should include both `infra/compose/auth.compose.yml` and `infra/compose/group.compose.yml` alongside the existing includes, apply the gateway block above on circleup-net, retain healthy PostgreSQL and Redis dependencies and leave the admin port private. Add a Group multi-stage image using the Auth Dockerfile pattern with the Group source allowlist, Maven selector `-pl services/group-service -am`, Group jar, non-root key owner, curl and internal ports 8087 and 9087. Mount only the CA certificate and that service's leaf and key. Keep the mandatory gRPC listener independent.
4. Person A (Group) and Person D (Call and Events) should adopt the Auth security bean pattern. Inject the configured C-01 directory and pass `ApisixGatewayTrustVerifier.fromDirectory(root)` to the existing GatewayHeaderFilter with each service's own error handlers. Retain default denial when the directory is absent. Copy the Auth server SSL settings below with the correct service name. Use a verified HTTPS health probe. Migrate random-port tests to trust a temporary CA. Location needs the same treatment when integrated. Node Media and Expense require their own TLS peer verification before accepting identity.

```yaml
server:
  forward-headers-strategy: none
  ssl:
    enabled: true
    client-auth: want
    trust-certificate: file:${CIRCLEUP_CERTS_DIR}/ca/ca.crt
    certificate: file:${CIRCLEUP_CERTS_DIR}/group-service/group-service.crt
    certificate-private-key: file:${CIRCLEUP_CERTS_DIR}/group-service/group-service.key
```

### Verification after owner changes

Use a dedicated test project with fresh data and synthetic users. Only its process may set GROUP_MIN_ACCOUNT_AGE=PT0S. From the root in PowerShell run

```powershell
docker compose -p circleup-cp1 config --quiet
docker compose -p circleup-cp1 up --build -d postgres redis auth-service group-service apisix
$env:NODE_EXTRA_CA_CERTS = "infra/certs/ca/ca.crt"
$env:GATEWAY_URL = "https://localhost:9443"
node infra/scripts/cp1-smoke.mjs
```

Require registration, login, group creation, invitation and acceptance through the gateway. From an isolated network client try protected paths with forged identity and no certificate, then a non-gateway leaf (expect 401 or TLS refusal). A USER token with forged ADMIN must get 403 on admin routes. Check expired, revoked and blocked sessions and external verification denial. An APISIX test using mock upstreams alone does not establish CP1 success.
