# UI elements that wait for a backend

The web app shows these elements disabled, marked "Coming soon". Each one has a flag in
[`config/feature-flags.env`](../config/feature-flags.env): `true` shows the disabled element, `false` hides it.
Restart or rebuild the web app after changing a flag.

When a feature is built, replace its `soon: true` entry in the web app with the real action, and swap the `SOON_` flag
for a `FEATURE_` flag. Sizes: S is up to 2 days, M is 3 to 5 days, L is more than a week, for one person including tests.

| Element | Where it appears | Backend work needed | Flag | Size |
|---|---|---|---|---|
| Photo in chat | Paperclip menu, "Photo in chat" | Media Service: an upload that belongs to a chat rather than an album, with its own size rule. Chat Service: an `IMAGE` message type, an attachment reference on `messages` (new migration), and a membership check before a photo is shown. | `SOON_CHAT_PHOTOS` | L |
| File | Paperclip menu, "File" | Media Service: more content types, a size rule and a virus scan. Chat Service: a `FILE` message type with name and size. Reuses the attachment reference. | `SOON_CHAT_FILES` | M after "Photo in chat", else L |
| Poll or checklist | Paperclip menu, "Poll or checklist" | Chat Service: `polls`, `poll_options` and `poll_votes` tables, endpoints to create, vote and close, and a WebSocket event for new votes. | `SOON_POLLS` | L |
| Forward | Message menu (right-click, or the arrow beside a message) | Chat Service: an endpoint that copies a message to another group after checking membership in both, and a "forwarded from" field on `messages`. | `SOON_FORWARD_MESSAGE` | M |
| Edit | Message menu, on your own messages | Chat Service: `PUT .../messages/{messageId}` for the sender, an `edited_at` column, a rule for how long editing is allowed, and an `EDITED` WebSocket event. | `SOON_EDIT_MESSAGE` | M |
| Pin | Message menu | Chat Service: a `pinned_messages` table, pin and unpin endpoints for owners and admins, and a WebSocket event. The web app also needs a pinned bar under the chat header. | `SOON_PIN_MESSAGE` | M |
| Contacts | Main menu | Auth Service: a `contacts` table and endpoints to add, list and remove. Adding by email or phone must not reveal whether an account exists. Group Service: inviting a contact directly. | `SOON_CONTACTS` | L |

Expenses are announced in the chat (`FEATURE_EXPENSE_CARDS`): the card shows the total, how it was split, your share and
a button to pay just that (`FEATURE_SHARE_PAYMENTS`). An expense made while the chat is down gets no card.

Events and payments are announced too (`FEATURE_EVENT_CARDS`, `FEATURE_PAYMENT_CARDS`): the event card shows the date, the
place and who is going, with the answer buttons, and the payment card says who paid whom and how much. An event or a
payment made while the chat is down gets no card.

Personal chats have expenses, events, payments, polls and shared locations as well (`FEATURE_DIRECT_CARDS`), with the same
cards. Location Service takes the ID of a personal chat in place of a group ID; a block ends both people's access. They also
show each call as a bubble that calls back when clicked (`FEATURE_CALL_MESSAGES`), can be muted
(`FEATURE_DIRECT_CHAT_MUTE`), and have a profile page with the shared photos, files and links (`FEATURE_SHARED_MEDIA`;
groups have these lists in their info). Both pages open the photo albums, expenses, payments, events and map of the chat;
Back leads to the page they were opened from. In a personal chat both people see the albums, and a block ends adding to them.

Shared locations are not announced in the chat yet, but the base for it is there: the
Chat Service stores card messages (`PHOTO`, `VOICE`, `FILE`, `EXPENSE`, `EVENT`, `LOCATION`, `PAYMENT`) that the owning
service posts with the gRPC method `PostCardMessage`, and the web app draws each with its own file in
`frontend/web/src/features/chat/cards/`. Until a card is built, that file shows an icon and the message's preview text.
"Photo in chat" and "File" use the same base, so they no longer need a message type or migration in the
Chat Service.

Voice messages are built (`FEATURE_VOICE_MESSAGES`): the microphone button records up to 5 minutes or 10 MB, in groups and
direct chats. Media Service stores the recording as a chat attachment of kind `VOICE` (`V5__chat_voice_messages.sql`) and
tells its type from the bytes; Chat Service keeps its length (`V11__voice_messages.sql`). While recording, a bar shows the microphone's level; if nothing
is heard, the app says so and offers another microphone, and a silent recording is not sent. Not there: a drawn waveform,
playback speed, and a virus scan (as for files). The length is what the sender's app reports; the 10 MB limit is what holds.

## Direct Calls & Direct Chat Rollout
- `FEATURE_SHARES_GROUP=true`: Added `GroupService.SharesGroup(user_a, user_b)` mTLS gRPC endpoint to verify shared group membership before direct calls or direct chats.
- `FEATURE_USER_BLOCKS=true`: Added silent `user_blocks` table (`V4__user_blocks.sql`), `GroupService.IsBlocked(user_a, user_b)` gRPC, `/api/v1/blocks` REST endpoints, Member Profile modal with Block/Unblock, and Settings → Blocked users list.
- `FEATURE_DIRECT_CALLS=true`: Added `DIRECT` scope in Call Service (`V5__direct_calls.sql`, `POST /api/v1/calls/direct`, `GET /api/v1/calls/direct/{targetUserId}/active`, R-CALL-5 `directCallsEnabled`), 2-participant LiveKit rooms, single-callee ringing, history tracking, Member Profile / Members / Contacts launch actions, and Admin Call Rules editor support.
- `FEATURE_DIRECT_CHAT=true`: Added 1:1 personal direct conversations (`V8__direct_chats.sql`, `/api/v1/chats/direct`, `GetRules.direct_messages_enabled`, `PostDirectCallSystemMessage`), mutual silent block enforcement on sends/edits/pins/reactions/forwards/typing/presence/notifications while keeping history readable with a neutral composer notice, Admin Chat Rules `R-CHAT-4`, unified Groups + Direct Chats sidebar with unread badges and New Chat picker, `/chats/:conversationId` Direct Chat view with Voice/Video call header actions, and entry points in Member Profile, Members, and Contacts.

## Privacy and sessions
- `FEATURE_ACTIVE_SESSIONS=true`: Settings → Privacy and Security lists where you are signed in. Auth Service keeps one
  `user_sessions` row per sign-in (`V4__user_sessions.sql`) with the browser's name and no IP address.
  `GET /api/v1/users/me/sessions` lists them, `DELETE /api/v1/users/me/sessions/{id}` signs one out and
  `DELETE /api/v1/users/me/sessions` all the others. The refresh token is revoked and the access token refused at once.
- `FEATURE_PASSWORD_RESET=true`: "Forgot password?" on the sign-in page e-mails a link that works once, for 30 minutes
  (`V5__password_reset_tokens.sql`, only the SHA-256 hash of the token is kept). `POST /api/v1/auth/password/forgot`
  answers `202` with the same text for every address; more than 3 requests in 15 minutes, for one e-mail address or from one
  network address, get `429 TOO_MANY_REQUESTS`. `POST /api/v1/auth/password/reset` answers `400 INVALID_OR_EXPIRED_TOKEN`
  for a link that is wrong, old, used or replaced; a reset signs the account out everywhere and writes `PASSWORD_RESET` to
  the audit log. Accounts made with Google can set their first password this way. Locally the e-mails go to Mailpit:
  `docker compose up -d mailpit`, then <http://localhost:8025>.
- `FEATURE_LAST_SEEN_PRIVACY=true`: last seen for everyone who shares a group with you, or nobody
  (`/api/v1/chat/privacy`, see the Chat Service README).

## Calling chosen members, ringing again, event places
- `FEATURE_CALL_MEMBERS=true`: starting a group call asks whether to call everyone or chosen members
  (`memberIds` in `POST /api/v1/groups/{groupId}/calls`). Members who are not chosen are neither rung nor notified, but can
  join from the group. In a call, the People panel shows who is in it, ringing, declined, left or did not answer, and rings
  them again (`POST /api/v1/calls/{callId}/ring`, for people in the call only; the same person at most once in 10 seconds
  while their phone still rings). An unanswered call offers "Call again" with the same people. Call Service: `V6__ring_members.sql`.
- `FEATURE_EVENT_PLACES=true`: an event's place can be typed, set on a map, or both. Clicking it opens Google Maps with
  directions, to the point on the map if there is one. Events Service keeps the point (`V2__event_places.sql`). The map
  is the Location window of the chat, without live location; what is typed there goes to Photon (photon.komoot.io).

## Splitting an amount
- `FEATURE_SPLIT_REQUESTS=true`: "View details" on expense cards in the chat (who has paid, marking a share as paid with a note) and "Send reminder" for whoever paid the bill
  (`POST /api/v1/expenses/{expenseId}/remind`, once an hour for each expense; members who have not paid get a notification).
  The form asks for the amount first, then splits it evenly, by amounts, by shares or by percentages. Expense Service:
  `V6__split_shares_reminders.sql`. Marking a share as paid only records it: no money moves. Only
  the person who received the money can do it (whoever paid the bill), not the one who owes and not a group admin.
- `FEATURE_SHARE_PAYMENTS=true`: "Pay" on the user's own share, with Razorpay. The order names the
  expense (`expenseId` in `POST /api/v1/payments/orders`), so the payment counts on that expense only; Expense Service says
  how much is left. Needs the payment rule to allow payments. `FEATURE_ONLINE_PAYMENTS` is still about paying whole balances
  on the Expenses page. Payment Service: `V5__payment_expense.sql`.
- Whoever created an expense can edit or delete it, from its card in the chat or on the Expenses page. The owner and admins of
  the group can only delete it, once it is fully paid; everyone else can view it and pay. The creator's "Clear finished" deletes all their cancelled and
  fully paid ones (`DELETE /api/v1/expenses/{expenseId}?remove=true`). A deleted expense leaves the list for everyone, its
  card in the chat stays. If something was still to be paid it is cancelled too; one that was fully paid keeps counting, so
  no balance changes. Expense Service: `V7__remove_expenses.sql`.
- An edit can still change the amount and the split after somebody has paid, but nobody's share can go below what they paid.
