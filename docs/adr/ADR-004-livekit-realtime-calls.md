# ADR-004: LiveKit SFU for Real-Time Group Audio & Video Calls

- **Status:** Accepted
- **Date:** 2026-12-23
- **Deciders:** Call Service & Infrastructure Owners (Task D-01 / D-11)

## Context

CircleUp requires low-latency 1:1 and multi-party audio/video group calls (`FR-CALL-*`), enforced group membership (`GroupService.IsMember`), configurable call participant caps (`R-CALL-2` / `maxCallUsers`), call ringing notifications (`GroupService.NotifyGroup` -> `CALL_RINGING`), event-linked call launches (`CallService.StartCall` from `events-service`), and phone/desktop browser compatibility behind NAT/Docker.

Building custom WebRTC peer-to-peer mesh routing or a bespoke SFU inside Spring Boot would add fragile ICE/TURN/SFU state handling and exceed mobile/browser upstream bandwidth as group sizes grow.

## Decision

Adopt **LiveKit Server (`livekit/livekit-server:v1.14.1`)** as the dedicated WebRTC Selective Forwarding Unit (SFU), orchestrated by `call-service`:

1. **Isolated SFU Runtime (`infra/compose/livekit.compose.yml`, `infra/livekit/livekit.yaml`)**:
   - Exposes `7880/tcp` (WebSocket signaling + Twirp HTTP API), `7881/tcp` (ICE/TCP fallback when UDP is blocked), and a single multiplexed `7882/udp` media port (`--node-ip=${LIVEKIT_NODE_IP:-127.0.0.1}`).
   - `auto_create: true` with `empty_timeout: 300` and `departure_timeout: 20`.
2. **Server-Side Room Control & Token Signing (`call-service`)**:
   - `LiveKitRoomClient` invokes LiveKit Twirp `/twirp/livekit.RoomService/` (`CreateRoom`, `DeleteRoom`, `RemoveParticipant`) over internal `http://livekit:7880`, setting `max_participants` and room metadata centrally before participants join.
   - `LiveKitTokenSigner` signs short-lived HS256 JWT join tokens scoped per room, user identity, and allowed publish sources (`microphone`, optional `camera` for video calls only, preventing audio-only users from publishing video tracks even if client UI is modified).
   - Secrets arrive only through `LIVEKIT_API_KEY` and `LIVEKIT_API_SECRET` environment variables (never hardcoded into `livekit.yaml`).
3. **Gateway Separation**:
   - REST signaling and call lifecycle endpoints (`/api/v1/groups/{groupId}/calls/**`, `/api/v1/calls/**`) flow through APISIX on `9443` with `forward-auth` (`8082` upstream).
   - Media/RTMP WebRTC streams connect directly to LiveKit ports (or via Vite's `/livekit` proxy during `npm run dev:lan` phone HTTPS testing).

## Alternatives Considered

- **Pure WebRTC Peer-to-Peer Mesh:** Simple signaling but fails quickly past 3–4 participants due to $O(n)$ upstream encoding load on phone browsers and inconsistent mobile NAT traversal.
- **Kurento / Janus / Custom Pion Service:** Greater integration effort and weaker first-class TypeScript/React SDK support compared with `@livekit/components-react` and `livekit-client`.

## Consequences

### Positive
- Single-UDP-port multiplexing (`7882/udp`) avoids publishing ephemeral port ranges in Docker Compose and corporate/campus firewalls.
- Authorization, call-type enforcement (`CALL_TYPE_AUDIO` vs `CALL_TYPE_VIDEO`), and `maxCallUsers` limits remain strictly server-enforced via LiveKit room settings and HS256 token grants.
- Clean separation between domain call state (`call_db` + `CallAutoEndScheduler` every `30s`) and real-time media forwarding.

### Negative & Mitigations
- Browsers on LAN phones require HTTPS to access `getUserMedia` and an externally reachable `--node-ip`. Mitigated via Vite `dev:lan` HTTPS proxy and documented workflow in `docs/D14-laptop-phone-call-test.md`.
- `LIVEKIT_API_KEY`/`LIVEKIT_API_SECRET` must match identically between `livekit` and `call-service` containers. Mitigated by shared variable names and fallback defaults in `.env.example`, `livekit.compose.yml`, and `call.compose.yml`.
