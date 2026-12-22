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

## Events (`src/features/events/`)
Group events on Events Service (`/api/v1/groups/{groupId}/events`, `/api/v1/events/**`).

- **Events list** (`/events`): your upcoming events across groups (those you answered Going or Maybe), and every upcoming or past event of a group you pick. The group page (`/groups/:groupId`) has the same list in its **Events** tab.
- **Create / edit form**: title, start, optional end, location and description. Times are entered in the browser's time zone and sent as UTC. The form checks what the server checks (start in the future, end after start, lengths). Members are told about new and changed events.
- **Event page** (`/events/:eventId`):
  - **RSVP**: Going, Maybe or Can't go, or clear your answer, until the event starts. Shows the counts and who answered what.
  - **Reminders**: preset or custom times before the start (up to 30 days, as many as R-EVT-3 allows). They go to members who answered Going or Maybe. Everyone sees them; the organiser and group owners and admins add and remove them.
  - **Call the group**: the organiser or an owner or admin starts an audio or video call for the event (it rings every member and opens the call screen), or sends a "join now" notification without a call. Anyone can join the group's call from here while it is on.
  - The organiser and group owners and admins can edit the event before it starts, cancel it until it ends, and delete it.
- **Notices**: a "join now" prompt shows over any page when the organiser notifies the group (`EVENT_CALL`). Reminders and new, changed and cancelled events show as toasts. Both come over the same `/ws/notifications` stream as calls.
