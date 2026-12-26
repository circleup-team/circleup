# Chat Service

Group chat for CircleUp (D-18, live delivery and unread counts D-20). Java 21, Spring Boot, database `chat_db`.
HTTPS 8088 and mTLS gRPC 9088 (`proto/src/main/proto/chat.proto`) are internal
to circleup-net. Apps reach it through APISIX (`infra/apisix/routes/chat.yaml`).
The internal health endpoint is `GET /actuator/health`.

## Endpoints

All need a bearer token. Only members of the group can send or read; Chat
Service asks Group Service (`IsMember`, gRPC 9087) on every request.

| Method and path | What it does |
| --- | --- |
| `POST /api/v1/groups/{groupId}/messages` | Sends `{"body":"...","clientMessageId":"<uuid, optional>","replyToId":"<uuid, optional>"}`. `replyToId` must be a member's message of the same group that is not deleted, else 400. 201 with the message. Resending with the same `clientMessageId` returns the stored message with 200, so a retry after a timeout never posts twice. With `"attachment":{"attachmentId","kind","fileName","contentType","sizeBytes","durationMs"}` it sends what was uploaded to Media Service (`IMAGE`, `FILE`, or `VOICE` with its length, at most 5 minutes; `FEATURE_VOICE_MESSAGES`), and `body` is an optional caption. |
| `GET /api/v1/groups/{groupId}/messages?before=&limit=` | History, oldest first. `limit` 1 to 100 (default 50). Pass the `nextBefore` of a page as `before` to get older messages; `hasMore` says whether there are any. |
| `GET /api/v1/groups/{groupId}/messages/search?q=&before=&limit=` | Members' messages that contain `q` (1 to 100 characters, any case, taken literally) in the whole history, newest first: `{"items","hasMore","nextBefore"}`. Pages work as in the history. 404 with `FEATURE_CHAT_SEARCH` off. |
| `DELETE /api/v1/groups/{groupId}/messages/{messageId}` | Deletes one of your own messages: 200 with it, now `deleted` and without `body`. The row stays so the history keeps its place. Someone else's message or a SYSTEM one: 403; not in this group: 404. Deleting again returns it unchanged. |
| `GET /api/v1/groups/{groupId}/messages/unread` | `{"groupId","unreadCount","lastReadMessageId"}`: messages from others (SYSTEM ones too) after your read position, not counting deleted ones. Your own sends move your position. |
| `PUT /api/v1/groups/{groupId}/messages/read` | `{"messageId":"..."}` marks everything up to that message as read and returns the new count. The position never moves back. 404 for a message of another group. |
| `GET /api/v1/groups/{groupId}/messages/reads` | `{"groupId","members":[{"userId","lastReadAt"}]}`: how far every other current member has read (`createdAt` of the newest message they read, null if none). For the read ticks; 404 with `FEATURE_READ_TICKS` off. |
| `PUT /api/v1/groups/{groupId}/messages/{messageId}/reaction` | `{"emoji":"👍"}` puts your emoji on a message, in place of the one you had. One of 👍 ❤️ 😂 😮 😢 🙏 🔥 🎉. 204; 404 for a deleted or SYSTEM message, or with `FEATURE_MESSAGE_REACTIONS` off; 403 when chat is off for you (R-CHAT-1). |
| `DELETE /api/v1/groups/{groupId}/messages/{messageId}/reaction` | Takes your emoji off. 204, also when there was none. |
| `POST /api/v1/groups/{groupId}/messages/{messageId}/pin` | `{"duration":"24h"}`, `"7d"` or `"always"` pins the message (group owner and admins). Without a body the pin stays; any other value: 400. Pinning again starts the time anew. The message then has `pinnedAt`, `pinnedBy` and `pinnedUntil` (null: stays). |
| `DELETE /api/v1/groups/{groupId}/messages/{messageId}/pin` | Unpins it (group owner and admins). |
| `GET /api/v1/groups/{groupId}/pinned` | The messages pinned now, newest pin first. A pin whose time is over is not in it. |
| `GET /api/v1/groups/{groupId}/presence` | `{"groupId","members":[{"userId","online","lastSeenAt","hidden"}]}` for every current member. Someone who shows their last seen to nobody has `hidden: true`, `online: false` and no `lastSeenAt`, except in their own answer. Members only, so people who share no group cannot see it of each other. 404 with `FEATURE_PRESENCE` off. |
| `GET /api/v1/chat/privacy` | `{"lastSeen":"EVERYONE"}` or `"NOBODY"`: who sees the caller online and their last seen. 404 with `FEATURE_LAST_SEEN_PRIVACY` off; what people chose still counts then. |
| `PUT /api/v1/chat/privacy` | The same body sets it; anything else: 400. |
| `GET /api/v1/chat/rules/effective` | The chat rules that apply to the caller. |
| `GET /api/v1/admin/chat/rules` | Admins: every rule row. |
| `PUT /api/v1/admin/chat/rules/{scope}/{scopeId}` | Admins: replace the rules of `GLOBAL/GLOBAL`, `REGION/{region}` or `ORG/{orgId}`. Each change is written to `audit_log`. |

Errors use the shared `ApiError` body: 400 empty or too long message, bad
`limit` or `before`; 401 no token; 403 not a member, or chat is off; 429 past
the per-minute limit; 503 Group Service not reachable.

A message is a JSON object with `messageId`, `groupId`, `senderId` (null for
SYSTEM), `type`, `body` (null once deleted), `createdAt` and `deleted`. `type` is
`TEXT`, `SYSTEM`, `POLL` or a card: `PHOTO`, `VOICE`, `FILE`, `EXPENSE`, `EVENT`,
`LOCATION` or `PAYMENT` (see "Cards"), or `CALL` for a call between two people. A `CALL` message has `call` with
`video`, `outcome` (`ANSWERED`, `MISSED`, `DECLINED` or `CANCELLED`) and `durationSeconds`. A reply also has `replyTo`: `messageId`, `senderId`, `body` (the
first 200 characters, null once deleted) and `deleted` of the message it answers. A message with reactions has `reactions`:
`[{"emoji","userIds"}]`.

## Live messages: `/ws/chat`

Open `wss://<gateway>/ws/chat?token=<access token>` (APISIX route
`chat-websocket`; browsers cannot set headers on a WebSocket). Then send JSON frames:

| Frame from the app | Answer |
| --- | --- |
| `{"type":"SUBSCRIBE","groupId":"..."}` | `SUBSCRIBED`, or `ERROR` with `message` for a non-member. Up to 20 chats per connection. |
| `{"type":"UNSUBSCRIBE","groupId":"..."}` | `UNSUBSCRIBED` |
| `{"type":"TYPING","groupId":"..."}` (every 3 s while the member writes) | None. The others with that chat open get `{"type":"TYPING","groupId","userId"}`. Only for a followed chat, at most one a second; never stored. `FEATURE_TYPING_INDICATOR` |
| `{"type":"PING"}` (every 25 s or so, to keep the gateway from closing an idle socket) | `PONG` |

For each followed chat the server sends `{"type":"MESSAGE","groupId","message"}`
for a new message and `{"type":"DELETED","groupId","message"}` for a deleted one.
When a member marks the chat read further, it sends
`{"type":"READ","groupId","userId","lastReadAt"}` (`FEATURE_READ_TICKS`). Sending a
message also moves the sender's position; the `MESSAGE` itself tells that.
`{"type":"REACTION","groupId","messageId","userId","emoji"}` gives a member's emoji
on a message now, without `emoji` when they took it off.
Every instance publishes these on the Redis channel `circleup:chat` and delivers
them to its own sockets, so it does not matter which instance a member is on.
Someone removed from the group gets an `ERROR` for it within 20 seconds and no
more of its messages.

**Online and last seen.** A user is online while they have any `/ws/chat`
connection, following a chat or not; the web app keeps one open while signed in.
`chat:online:<userId>` is renewed every 20 seconds and lapses after 60;
`chat:last-seen:<userId>` is kept for 90 days. This does not affect who is notified.

**Away members are notified.** A member who does not have the chat open (no
subscribed socket, tracked in the Redis sorted set `chat:presence:<groupId>`) gets
a `CHAT_MESSAGE` notification through Group Service `NotifyGroup`, titled "New
message in <group>" with a preview of the text, and `data` `groupId` and
`messageId`. They are told once, then not again for that group until they mark
the chat read or 10 minutes pass (`chat:notified:<groupId>:<userId>`). This runs
after the send has answered; if Group Service is down the message is still sent.

**System messages.** Other services add a SYSTEM line with the gRPC method
`PostSystemMessage(group_id, body)`. Call Service posts "Video call started" /
"Audio call started" and how the call ended. SYSTEM messages count as unread and
go live, but notify nobody.

## Cards

A card is a message about something another service owns. It has a `referenceId`,
the ID in that service, and its `body` is a short preview. The preview is what the
group list, notifications, replies and the pinned bar show; the card itself loads
live data from the owning service, which checks membership again.

The owning service posts the card once its own data is stored, with the gRPC method
`PostCardMessage(conversation_id, type, reference_id, preview, sender_id,
sender_org_id, sender_region)`:

- The sender must be a member, and chat must be on for them (R-CHAT-1). `PHOTO`,
  `VOICE` and `FILE` also count towards R-CHAT-3.
- There is one card per type, `reference_id` and conversation. Repeating the call
  returns the first message with `created` false, even if it was deleted since.
- Apps cannot post cards: there is no REST endpoint for it.
- Deleting the message removes only the card, not what it is about.

Cards act like members' messages: they go live, notify away members and can be
answered, pinned, reacted to and deleted by the sender. They cannot be edited or
forwarded, and search covers only text.

Direct chats take cards too (`FEATURE_DIRECT_CARDS`). An owning service checks who is
in one with the gRPC method `GetDirectParticipants`. Call Service posts ended direct
calls with `PostDirectCallMessage` (`FEATURE_CALL_MESSAGES`), once per call.

## Shared media and mute

- `GET /api/v1/groups/{groupId}/messages/shared?kind=MEDIA|FILES|LINKS&before&limit`:
  the photos, files or messages with links of a chat, newest first
  (`FEATURE_SHARED_MEDIA`). Works for groups and direct chats, members only.
- `PUT /api/v1/chats/direct/{conversationId}/mute` with `{"muted":true}`: no
  notifications from this direct chat for the caller (`FEATURE_DIRECT_CHAT_MUTE`).

## Conversations

`conversations` has one row per chat, with `type` `GROUP` or `DIRECT`. A group's
conversation ID is the group's ID, and `messages.group_id` holds the conversation ID
for both types. A trigger adds the `GROUP` row with a group's first message. Nothing
creates `DIRECT` rows yet; one must exist before the conversation's first message.
Membership of every conversation is still asked of Group Service (`MembershipGuard`).

## Feature flags

The `FEATURE_*` values come from `config/feature-flags.env`, shared with the web
app. Used here: `FEATURE_READ_TICKS`, `FEATURE_TYPING_INDICATOR`,
`FEATURE_PRESENCE`, `FEATURE_MESSAGE_REPLIES`,
`FEATURE_MESSAGE_REACTIONS`, `FEATURE_CHAT_SEARCH`, `FEATURE_VOICE_MESSAGES`,
`FEATURE_DIRECT_CARDS`, `FEATURE_CALL_MESSAGES`, `FEATURE_SHARED_MEDIA`, `FEATURE_DIRECT_CHAT_MUTE`. Recreate the container after a
change. A flag that is not set counts as on.

## Rules

Each rule comes from the user's ORG if set there, else their REGION, else GLOBAL.

| Rule | Column | GLOBAL default |
| --- | --- | --- |
| R-CHAT-1 members can send messages (reading stays allowed) | `chat_enabled` | true |
| R-CHAT-2 longest message, in characters | `max_message_length` (1 to 4000) | 2000 |
| R-CHAT-3 messages per member, group and minute | `max_messages_per_minute` (1 to 600) | 30 |

Rules are cached in Redis under `chat:rules:<scope>:<scopeId>` and the minute
counters live under `chat:rate:<groupId>:<userId>:<minute>`. If Redis cannot
count, messages are allowed rather than blocked.

## Tables (Flyway, `src/main/resources/db/migration`)

`messages`, `chat_reads` (read position per member and group, for unread
counts), `rules` and `audit_log`. `V2` adds `messages.reply_to_id`,
`V3` the table `message_reactions`, `V4` polls, `V5` edit, forward and pin,
`V6` `messages.reference_id`, the card types and `conversations`.
`V10` adds `last_seen_hidden`, one row for each user who hides their last seen.
`V12` adds the `CALL` type with its columns, `direct_chat_mutes` and an index for shared media.
`V9` adds `messages.pinned_until`; pins made before it stay. A job looks every 15 s
(`circleup.chat.pins.expiry-interval`) for pins whose time is over, takes them off and sends
`MESSAGE_UNPINNED` to the open chats.

## Local setup

1. From the repository root run `bash infra/certs/generate-certs.sh`. It adds
   the chat-service certificate and keeps the existing CA and certificates.
2. A fresh PostgreSQL volume runs `infra/postgres/init.sql`. On an existing
   volume run only its chat-service block once as the database administrator.
3. Run `docker compose up -d --build chat-service`, then
   `docker compose up -d --force-recreate apisix` so APISIX loads the chat routes.
   Rebuild `call-service` too, so it posts call lines into the chat.
4. `docker compose ps chat-service` should show it healthy.

Tests: `mvn -pl services/chat-service -am test` (the integration tests need Docker).
