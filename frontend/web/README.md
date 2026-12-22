# CircleUp Web

React + TypeScript web application powered by Vite.

## Structure
- `src/shared/` — Shared UI components, hooks, utilities, and API clients
- `src/features/` — Domain feature modules
- `src/admin/` — Administrative views and tools

## Scripts
- `npm run dev` — dev server
- `npm run build` — typecheck and production build
- `npm run lint` — oxlint
- `npm test` — unit and render tests in `tests/` (Node test runner)

## Calls (`src/features/calls/`)
Group audio and video calls on Call Service and LiveKit.

- **Call button** on the group screen (`/groups/:groupId`) and on `/calls`: starts an audio or video call, or shows **Join call** when the group already has one.
- **Incoming-call screen**: shown over any page when a `CALL_RINGING` notification arrives on Group Service's `/ws/notifications` stream. Accept opens the call; Decline calls `POST /api/v1/calls/{callId}/decline`. It goes away when the call ends (`CALL_ENDED`) or after 60 seconds. Rings sent while the socket was down are picked up from unread notifications.
- **Call screen** (`/calls/:callId`): joins through `POST /api/v1/calls/{callId}/join` and connects to the LiveKit room with `@livekit/components-react`. It has a participant grid, mic, camera and screen-share controls, Leave, and End for everyone (for the caller and group owners and admins). Mic and camera changes are sent to `PATCH /api/v1/calls/{callId}/media`. Leaving the page leaves the call. The LiveKit code loads as a separate chunk, only when a call is joined.

Settings (optional, in `frontend/web/.env.local`):

| Variable | Default | Purpose |
| --- | --- | --- |
| `VITE_API_BASE_URL` | `https://localhost:9443/api/v1` | APISIX gateway |
| `VITE_NOTIFICATIONS_WS_URL` | gateway origin + `/ws/notifications` | Notification WebSocket, if it is served elsewhere |

The browser connects to the LiveKit address that Call Service returns with each join (`LIVEKIT_WS_URL` in the root `.env`).
