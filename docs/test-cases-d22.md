# D-22 chat test cases

TC-CHAT-01 to TC-CHAT-07 cover the Chat Service (D-18, D-20) and the web Chat tab and admin Chat Rules tab (D-22). In Java each ID is a JUnit tag. In the web tests each ID starts the test name.

| Case | Expected behavior | Java tests (`services/chat-service`, `services/call-service`) | Web tests (`frontend/web/tests`) |
|---|---|---|---|
| `TC-CHAT-01` | Members can send messages and read the history, oldest first and page by page. Non-members get 403, and another group's messages are never shown. | `MessageServiceTest`, `ChatIntegrationTest` | `chat.test.ts` (client paths, server error message), `chatReactComponents.test.ts` (empty chat, load error, older pages) |
| `TC-CHAT-02` | R-CHAT-1 to R-CHAT-3 apply. With chat off you can read but not send. Length is counted in characters (an emoji counts as 1). Sending faster than the per-minute limit gets 429. ORG overrides REGION, which overrides GLOBAL, and each change is audited. The admin Chat Rules tab checks the same limits (1 to 4000 characters, 1 to 600 messages a minute). | `MessageServiceTest`, `ChatIntegrationTest` | `chat.test.ts` (draft check, Chat Rules form and admin client), `chatReactComponents.test.ts` (read-only chat, over-long draft) |
| `TC-CHAT-03` | A send retried with the same `clientMessageId` is stored once, even when retries race. The web shows the send response and its live echo as one message. | `MessageServiceTest`, `ChatIntegrationTest` | `chat.test.ts` |
| `TC-CHAT-04` | A member with the chat open gets new messages live on `/ws/chat` through Redis pub/sub. Non-members can't subscribe. Unsubscribing stops delivery. The web socket subscribes, pings, reconnects with backoff, and reloads after it reconnects. | `ChatLiveIntegrationTest` | `chat.test.ts` (`ChatSocket`, frames, URL), `chatReactComponents.test.ts` |
| `TC-CHAT-05` | Members who don't have the chat open get one `CHAT_MESSAGE` notification, then none for that group until they read the chat. Closing the chat marks the member as away again. | `ChatLiveIntegrationTest`, `MessageServiceTest` | — |
| `TC-CHAT-06` | The unread count covers others' messages and SYSTEM messages after the read position, not counting deleted ones. Marking read never moves the position back. The Chat tab badge hides at 0 and shows 99+ past 99. | `ChatLiveIntegrationTest`, `ChatReadControllerTest` | `chat.test.ts` |
| `TC-CHAT-07` | Only the sender can delete a message, and only a TEXT message. The text is cleared, the message keeps its place in the history, and open chats see it go. Call Service posts "call started" and "call ended" as SYSTEM messages, which go live but notify nobody. | `MessageServiceTest`, `ChatLiveIntegrationTest`, `ChatGrpcServiceTest`, `CallChatAnnouncerTest` | `chat.test.ts`, `chatReactComponents.test.ts` |

Run the Java cases from the repository root with JDK 21 and Maven. The integration tests need Docker. To select one case, keep only its ID after `-Dgroups=`.

```
mvn -pl services/chat-service,services/call-service -am test -Dsurefire.failIfNoSpecifiedTests=false "-Dgroups=TC-CHAT-01 | TC-CHAT-02 | TC-CHAT-03 | TC-CHAT-04 | TC-CHAT-05 | TC-CHAT-06 | TC-CHAT-07"
```

Run the web cases from `frontend/web`:

```
node --test --test-name-pattern="TC-CHAT" tests/chat.test.ts tests/chatReactComponents.test.ts
```

Run end to end on the Docker stack through APISIX (9 checks, D-20) from the repository root:

```
NODE_EXTRA_CA_CERTS=infra/certs/ca/ca.crt node infra/scripts/d20-chat-smoke.mjs
```
