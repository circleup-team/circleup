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
2. **Untrusted Header Stripping (`global_rules`, `serverless-pre-function` priority `10000`):** Removes any client-supplied `X-User-Id`, `X-User-Role`, `X-User-Region`, and `X-User-Org` headers before `cors`, `forward-auth`, or upstream routing.
3. **CORS (`global_rules`, `cors` priority `4000`):** Allows `localhost` / `127.0.0.1` / LAN Vite dev origins with `Authorization`, `Content-Type`, `Idempotency-Key`, and `Sec-WebSocket-Protocol` headers and `allow_credential: true`.
4. **External Verification Blocking (`priority: 200`):** External requests to `/api/v1/auth/verify` are immediately rejected with `403`.
5. **Public Auth Routes:** `POST /api/v1/auth/register`, `POST /api/v1/auth/login`, `POST /api/v1/auth/refresh`, and `GET /api/v1/auth/public-key` route to `auth-service:8081` over HTTPS without `forward-auth`.
6. **Protected Routes & WebSockets (`forward-auth` priority `2002`):** Calls `https://auth-service:8081/api/v1/auth/verify` (`ssl_verify: true`). On `200`, injects verified `X-User-Id`, `X-User-Role`, `X-User-Region`, `X-User-Org` headers and proxies over HTTPS (`pass_host: node` with `proxy_ssl_verify on` against `ca.crt`). WebSocket routes (`/ws/location*`, `/ws/notifications*`) set `enable_websocket: true`.
7. **Admin Authorization (`serverless-post-function` priority `-2000`):** All `/api/v1/admin/**` routes run `forward-auth` first and then enforce `X-User-Role == ADMIN` at the gateway (`403` otherwise), complementing `SecurityConfigBase` in each service.

---

## Required Coordination & Dependencies

- **C-06 (`services/auth-service` — pending):** `GET /api/v1/auth/verify` (`200` + `X-User-*` headers for valid non-blacklisted non-blocked JWTs; `401`/`403` otherwise) must be implemented before protected routes pass `forward-auth` at runtime.
- **C-02 (`libs/common` — follow-up):** Services currently enforce `GatewayTrustVerifier.FAIL_CLOSED`; once the team finalizes gateway-to-service trust verification, configure the shared verifier cleanly.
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

