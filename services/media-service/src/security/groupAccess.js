import { ChatServiceUnavailableError } from '../grpc/chatClient.js';
import { GroupServiceUnavailableError } from '../grpc/groupClient.js';
import { HttpError } from '../middleware/auth.js';

/**
 * Checks group membership through Group Service gRPC (IsMember) before a user reads or
 * changes data that belongs to a group.
 *
 * @param {{ memberRole(groupId: string, userId: string): Promise<string|null> }} groupClient
 */
export function createGroupAccess(groupClient) {
  return {
    enforcing: true,
    async requireMember(groupId, user) {
      let role;
      try {
        role = await groupClient.memberRole(groupId, user.userId);
      } catch (err) {
        if (err instanceof GroupServiceUnavailableError) {
          throw new HttpError(503, 'Service Unavailable', 'Group membership could not be checked; try again shortly');
        }
        throw err;
      }
      if (!role) {
        throw new HttpError(403, 'Forbidden', 'You are not a member of this group');
      }
      return role;
    },
  };
}

/**
 * As {@link createGroupAccess}, for what is sent in a chat: the ID may also be a direct chat, whose
 * two people Chat Service knows (IsDirectParticipant).
 *
 * @param {{ memberRole(groupId: string, userId: string): Promise<string|null> }} groupClient
 * @param {{ isDirectParticipant(conversationId: string, userId: string): Promise<boolean> }} chatClient
 */
export function createChatAccess(groupClient, chatClient) {
  const groupAccess = createGroupAccess(groupClient);
  return {
    enforcing: true,
    async requireMember(conversationId, user) {
      try {
        return await groupAccess.requireMember(conversationId, user);
      } catch (refused) {
        if (!(refused instanceof HttpError) || refused.status !== 403) throw refused;
        let participant;
        try {
          participant = await chatClient.isDirectParticipant(conversationId, user.userId);
        } catch (err) {
          if (err instanceof ChatServiceUnavailableError) {
            throw new HttpError(503, 'Service Unavailable', 'Chat membership could not be checked; try again shortly');
          }
          throw err;
        }
        if (!participant) throw refused;
        return 'MEMBER';
      }
    },
  };
}

/**
 * No membership check. Used by unit tests that build the app with fake services, and by
 * local development without certificates (CIRCLEUP_INSECURE_DEV=true). The server never
 * uses it when certificates are configured.
 */
export const noGroupAccessCheck = Object.freeze({
  enforcing: false,
  async requireMember() {
    return null;
  },
});
