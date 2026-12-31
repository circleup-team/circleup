import { ChatServiceUnavailableError } from '../grpc/chatClient.js';
import { GroupServiceUnavailableError } from '../grpc/groupClient.js';
import { HttpError } from '../middleware/auth.js';

/** Returns true only for the group owner. */
export function isGroupAdminRole(role) {
  const normalized = typeof role === 'string' ? role.trim().toUpperCase() : '';
  return normalized === 'OWNER';
}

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
    requireGroupMember(groupId, user) {
      return this.requireMember(groupId, user);
    },
    async requireAdmin(groupId, user) {
      const role = await this.requireMember(groupId, user);
      if (!isGroupAdminRole(role)) {
        throw new HttpError(403, 'Forbidden', 'Only the group owner can manage the group profile photo');
      }
      return role;
    },
    async requireGroupInfoEditor(groupId, user) {
      const role = await this.requireMember(groupId, user);
      if (isGroupAdminRole(role)) {
        return role;
      }
      let permissions = null;
      if (typeof groupClient.groupPermissions === 'function') {
        try {
          permissions = await groupClient.groupPermissions(groupId);
        } catch (err) {
          if (err instanceof GroupServiceUnavailableError) {
            throw new HttpError(503, 'Service Unavailable', 'Group permissions could not be checked; try again shortly');
          }
          throw err;
        }
      }
      if (permissions?.editInfoMode === 'EVERYONE') {
        return role;
      }
      throw new HttpError(403, 'Forbidden', 'Only the group owner can manage the group profile photo');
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
 * As {@link createGroupAccess}, for albums: the ID may also be a direct chat (GetDirectParticipants).
 * Its two people see its albums; adding to them ends when one of them blocks the other.
 *
 * @param {{ memberRole(groupId: string, userId: string): Promise<string|null> }} groupClient
 * @param {{ directParticipants(conversationId: string, user: object):
 *           Promise<{ userIds: string[], canWrite: boolean }> }} chatClient
 */
export function createAlbumAccess(groupClient, chatClient) {
  const groupAccess = createGroupAccess(groupClient);
  return {
    enforcing: true,
    requireGroupMember(groupId, user) {
      return groupAccess.requireMember(groupId, user);
    },
    requireAdmin(groupId, user) {
      return groupAccess.requireAdmin(groupId, user);
    },
    requireGroupInfoEditor(groupId, user) {
      return groupAccess.requireGroupInfoEditor(groupId, user);
    },
    async requireMember(conversationId, user, { adding = false } = {}) {
      try {
        return await groupAccess.requireMember(conversationId, user);
      } catch (refused) {
        if (!(refused instanceof HttpError) || refused.status !== 403) throw refused;
        let direct;
        try {
          direct = await chatClient.directParticipants(conversationId, user);
        } catch (err) {
          if (err instanceof ChatServiceUnavailableError) {
            throw new HttpError(503, 'Service Unavailable', 'Chat membership could not be checked; try again shortly');
          }
          throw err;
        }
        if (!direct.userIds.some((id) => id.toLowerCase() === user.userId.toLowerCase())) throw refused;
        if (adding && !direct.canWrite) {
          throw new HttpError(403, 'Forbidden', 'You cannot add photos to this conversation');
        }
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
  async requireGroupMember() {
    return null;
  },
  async requireAdmin() {
    return null;
  },
  async requireGroupInfoEditor() {
    return null;
  },
});
