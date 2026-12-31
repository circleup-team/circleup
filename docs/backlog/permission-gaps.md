# Group permission gaps

Found while working on the group settings and permissions pages. None of these are fixed yet; each needs a backend change (4 is web only).

## 1. New groups let only the owner write (high priority)

- **Gap:** a new group starts with messages, editing and inviting set to owner only. People who join by invite cannot write until the owner finds the permission.
- **Where:** `GroupPermissionsDto.defaultsFor` and the column defaults in `V6__group_permissions.sql` (group-service); `defaultGroupPermissions` in `frontend/web/src/features/groups/groupPermissions.ts`.
- **Fix:** make "Send messages" default to `EVERYONE` in all three places, with a new migration for the column default. Decide whether groups that never saved permissions should change too: they read the same defaults.
- **Test:** create a group, join it as a second user, send a message, expect success. Check that a group with saved owner-only messages stays owner only.

## 2. Cards ignore mute, owner-only chat and slow mode

- **Gap:** a muted member, or any member of an owner-only chat, can still post expense, event, payment and location cards. A frozen group is not checked either.
- **Where:** `MessageService.postCard` in chat-service. It only calls `requireMember`, while normal messages go through the full write check.
- **Fix:** use the same write check as for normal messages. Decide first whether slow mode should count for cards, and whether an expense is still created when its card is refused.
- **Test:** `postCard` as a muted member, in an owner-only chat and in a frozen group: expect it to be refused. As the owner: expect it to work.

## 3. "Send photos and videos" off does not stop uploads

- **Gap:** with the permission off, a member can still upload to the group's Photos and Videos folders, and can still upload a chat attachment (only sending it is refused).
- **Where:** `services/media-service/src/photos/photosRoutes.js` (upload-url and confirm) and `services/media-service/src/chatAttachments/chatAttachmentsRoutes.js` (upload). Both only call `groupAccess.requireMember`.
- **Fix:** have media-service read the group's permissions and return 403 when the member may not send that kind of file.
- **Test:** permission off: member upload gets 403, owner upload works. Permission on: both work. Same for files and voice messages.

## 4. Losing the network during a token refresh signs the user out

- **Gap:** if the refresh request fails because of the network, the session is cleared and "Session expired" shows, though the session is still valid.
- **Where:** the `catch` of the token refresh in `frontend/web/src/shared/auth/authClient.ts`.
- **Fix:** clear the session only when the server refuses the token (401 or 403). Keep it on network errors and 5xx, and try again on the next request.
- **Test:** refresh fails with a network error: session kept, no dialog. Refresh gets 401: session cleared, dialog shown once.
