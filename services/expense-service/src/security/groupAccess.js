import { ChatServiceUnavailableError } from '../grpc/chatClient.js';
import { GroupServiceUnavailableError } from '../grpc/groupClient.js';
import { HttpError } from '../middleware/auth.js';

/**
 * Checks group membership through Group Service gRPC (IsMember) before a user reads or
 * changes data that belongs to a group.
 *
 * The ID may also be a direct chat, whose two people Chat Service knows (GetDirectParticipants).
 *
 * @param {{ memberRole(groupId: string, userId: string): Promise<string|null> }} groupClient
 * @param {{ directParticipants(conversationId: string, user: object):
 *           Promise<{ userIds: string[], canWrite: boolean }> } | null} chatClient null: groups only
 */
export function createGroupAccess(groupClient, chatClient = null) {
  async function directRole(conversationId, user, involving) {
    let direct;
    try {
      direct = await chatClient.directParticipants(conversationId, user);
    } catch (err) {
      if (err instanceof ChatServiceUnavailableError) {
        throw new HttpError(503, 'Service Unavailable', 'Chat membership could not be checked; try again shortly');
      }
      throw err;
    }
    const people = new Set(direct.userIds.map((id) => id.toLowerCase()));
    if (!people.has(user.userId.toLowerCase())) return null;
    if (involving) {
      if (!direct.canWrite) {
        throw new HttpError(403, 'Forbidden', 'You cannot add expenses to this conversation');
      }
      if (!involving.every((id) => people.has(id.trim().toLowerCase()))) {
        throw new HttpError(400, 'Bad Request', 'Only the two people of this chat can share the expense');
      }
    }
    return 'MEMBER';
  }

  return {
    enforcing: true,
    /**
     * @param {string[]} [involving] the people of an expense to be saved. In a direct chat they must be
     *        its two people, who must still be able to write to each other.
     */
    async requireMember(groupId, user, involving = null) {
      let role;
      try {
        role = await groupClient.memberRole(groupId, user.userId);
      } catch (err) {
        if (err instanceof GroupServiceUnavailableError) {
          throw new HttpError(503, 'Service Unavailable', 'Group membership could not be checked; try again shortly');
        }
        throw err;
      }
      if (!role && chatClient) role = await directRole(groupId, user, involving);
      if (!role) {
        throw new HttpError(403, 'Forbidden', 'You are not a member of this group');
      }
      return role;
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
