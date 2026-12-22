# CircleUp Web

React + TypeScript web application powered by Vite.

## Structure
- `src/shared/` — Shared UI components, hooks, utilities, and API clients
- `src/features/` — Domain feature modules
- `src/admin/` — Administrative views and tools

## Scripts
- `npm run dev` — dev server
- `npm run dev:lan` — HTTPS dev server on the LAN, for testing on a phone (see below)
- `npm run build` — typecheck and production build
- `npm run lint` — oxlint
- `npm test` — unit and render tests in `tests/` (Node test runner)

## Calls (`src/features/calls/`)
Group audio and video calls on Call Service and LiveKit.

- **Call button** on the group screen (`/groups/:groupId`) and on `/calls`: starts an audio or video call, or shows **Join call** when the group already has one.
- **Incoming-call screen**: shown over any page when a `CALL_RINGING` notification arrives on Group Service's `/ws/notifications` stream. Accept opens the call; Decline calls `POST /api/v1/calls/{callId}/decline`. It goes away when the call ends (`CALL_ENDED`) or after 60 seconds. Rings sent while the socket was down are picked up from unread notifications.
- **Call screen** (`/calls/:callId`): joins through `POST /api/v1/calls/{callId}/join` and connects to the LiveKit room with `@livekit/components-react`. It has a participant grid, mic, camera and screen-share controls, Leave, and End for everyone (for the caller and group owners and admins). Mic and camera changes are sent to `PATCH /api/v1/calls/{callId}/media`. Leaving the page leaves the call. The LiveKit code loads as a separate chunk, only when a call is joined.

- **Call alerts**: while a call rings, a ringtone plays (Web Audio, after the first tap or click on the page), Android phones vibrate, and the tab title flashes. When CircleUp is in the background, the ring also shows as a system notification with **Accept** and **Decline** (through the `public/ring-sw.js` service worker, which only handles notification clicks and caches nothing). A ring that stops unanswered in the background is replaced by "Missed group call". A prompt asks once to turn notifications on; **Calls** → **Call alerts** shows the state, turns the ringtone on or off and sends a test alert.
- **Phones**: the incoming-call screen fills the screen with large Decline / Accept buttons at the bottom (side by side in landscape). The call screen fills the space under the header, with icon-only controls; screen sharing is hidden where the browser cannot do it; the screen stays on during a call (Screen Wake Lock, where supported).

Settings (optional, in `frontend/web/.env.local`):

| Variable | Default | Purpose |
| --- | --- | --- |
| `VITE_API_BASE_URL` | `https://localhost:9443/api/v1` | APISIX gateway. A path such as `/api/v1` uses the page's own server. |
| `VITE_NOTIFICATIONS_WS_URL` | gateway origin + `/ws/notifications` | Notification WebSocket, if it is served elsewhere |
| `VITE_LIVEKIT_URL` | the address Call Service returns | LiveKit address for the browser: a `ws(s)://` URL, or a path such as `/livekit` on the page's own server |

Without `VITE_LIVEKIT_URL`, the browser connects to the LiveKit address that Call Service returns with each join (`LIVEKIT_WS_URL` in the root `.env`).

## Testing on a phone (`npm run dev:lan`)

`npm run dev:lan` serves the app over HTTPS (self-signed certificate) on every network interface, and proxies `/api` and `/ws` to APISIX and `/livekit` to LiveKit, so a phone on the same Wi-Fi only needs `https://<laptop-ip>:5173`. `.env.lan` sets the matching `VITE_API_BASE_URL` and `VITE_LIVEKIT_URL`. Set `LIVEKIT_NODE_IP` in the root `.env` to the laptop's Wi-Fi address so call media reaches the phone. Step-by-step guide and checklist: [docs/D14-laptop-phone-call-test.md](../../docs/D14-laptop-phone-call-test.md).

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
- **Phones**: rows put the badges under the text; header buttons wrap; Going / Maybe / Can't go are three equal buttons; call, reminder and "join now" buttons are full width and at least 44 px tall; the "join now" prompt becomes a bar along the bottom.
