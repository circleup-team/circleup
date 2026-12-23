# ADR-003: Apache APISIX API Gateway, Centralized Auth Verification, and Mutual TLS Trust

- **Status:** Accepted
- **Date:** 2026-12-23
- **Deciders:** CircleUp Security & Infrastructure Owners

## Context

CircleUp exposes seven backend services plus two WebSocket endpoints (`/ws/notifications*` and `/ws/location*`) to browser and mobile clients. Requiring every microservice to independently terminate public TLS, implement CORS, parse and verify asymmetric JWTs, check token revocation lists, and rate-limit or authorize routes would duplicate security-critical code across Java and Node.js services.

At the same time, trusting plain HTTP headers like `X-User-Id` and `X-User-Role` from downstream HTTP requests would allow privilege escalation or header spoofing if any caller on `circleup-net` or via misconfigured proxies could forge those headers.

## Decision

Terminate all external traffic at **Apache APISIX (`3.9.1-debian`)** and enforce **mTLS peer identity verification** between APISIX and backend services:

1. **Single HTTPS Gateway Edge (`9443` / HTTP `9080` -> `301`)**:
   - External clients only connect to APISIX on port `9443` (`TLSv1.2`/`TLSv1.3`, HTTP/2) or LiveKit WebRTC ports.
   - Route definitions in `infra/apisix/routes/*.yaml` are compiled deterministically into standalone `infra/apisix/apisix.yaml` using `build-apisix-yaml.py`.
2. **Global Header Stripping + Centralized `forward-auth`**:
   - Global rule `serverless-pre-function` (priority `10000`) strips every incoming `X-User-*` header before any plugin or upstream sees the request.
   - External access to `/api/v1/auth/verify` is explicitly denied (`403`).
   - Protected HTTP and WebSocket routes use `forward-auth` (`ssl_verify: true`) calling `https://auth-service:8081/api/v1/auth/verify`. `auth-service` validates the JWT signature, expiry, revocation status, and blocked account state, returning verified `X-User-Id`, `X-User-Role`, `X-User-Region`, and `X-User-Org` headers.
   - Admin routes add a `serverless-post-function` check requiring `X-User-Role == ADMIN`, complemented by Spring Security `hasRole("ADMIN")` inside services.
3. **Fail-Closed Mutual TLS Gateway Verification (`ApisixGatewayTrustVerifier`)**:
   - APISIX connects to Spring Boot upstreams (`8081`–`8087`) over HTTPS using `proxy_ssl_verify on` against `/etc/circleup/certs/ca/ca.crt` while presenting its C-01 client leaf certificate (`/etc/circleup/certs/apisix/apisix.crt`).
   - Services set `server.forward-headers-strategy: none`, configure `server.ssl.client-auth: want`, and wire `GatewayHeaderFilter` with `ApisixGatewayTrustVerifier.fromDirectory(certsDir)`.
   - `ApisixGatewayTrustVerifier` rejects `X-User-*` identity headers unless the TLS connector presents a valid client leaf signed directly by the configured CircleUp CA with Extended Key Usage `clientAuth` (`1.3.6.1.5.5.7.3.2`) and exact DNS SAN `apisix` — failing closed if the certificate directory is missing or invalid.

## Consequences

### Positive
- JWT verification, revocation enforcement, CORS, HTTPS edge termination, and header scrubbing are centralized in `auth-service` and APISIX without duplicating auth logic across 7 services.
- Even if another container inside `circleup-net` sends forged `X-User-Id` / `X-User-Role` headers to `group-service` or `auth-service`, `GatewayHeaderFilter` rejects the unverified identity unless the peer holds the exclusive `apisix` mTLS leaf certificate.
- Certificates and private keys stay outside Git (`infra/certs/generate-certs.sh`), preventing committed secrets.

### Negative & Mitigations
- Local end-to-end testing requires generating dev certificates (`bash infra/certs/generate-certs.sh --verify`) and mounting read-only cert volumes per container. Mitigated by `docs/cp1-checklist.md` and documented troubleshooting in `infra/apisix/README.md`.
- Node.js services (`media-service`, `expense-service`) currently run plain HTTP (`8083`, `8086`) on `circleup-net` and must adopt matching TLS client-peer verification before full internal zero-trust parity with the Java services (`infra/apisix/README.md` rollout notes).
