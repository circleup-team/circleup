import { isFlagOn } from '../../shared/flags/index.ts';
import { createFriendsClient } from '../friends/friendsClient.ts';
import type { ApiErrorPayload } from '../../shared/auth/index.ts';
import {
  GroupsApiError,
  type ContactDto,
  type CreateGroupRequest,
  type CreateInviteRequest,
  type GroupBanDto,
  type GroupDto,
  type GroupJoinRequestDto,
  type GroupMemberDto,
  type GroupPermissionsDto,
  type GroupSettingsDto,
  type InviteDto,
  type InvitePreviewDto,
  type InviteStatus,
  type ListGroupsParams,
  type MuteMemberRequest,
  type PagedResponseDto,
  type UpdateGroupPermissionsRequest,
  type UpdateGroupRequest,
} from './types.ts';

export type AuthorizedFetch = (pathOrUrl: string, init?: RequestInit) => Promise<Response>;

/**
 * Derives the gateway origin/root so group routes resolve to {@code /api/groups} and
 * {@code /api/invites} even when {@code apiBaseUrl} includes {@code /api/v1}.
 */
export function resolveGroupsGatewayRoot(apiBaseUrl: string): string {
  const trimmed = apiBaseUrl.trim().replace(/\/+$/, '');
  return trimmed.replace(/\/api\/v1$/i, '');
}

async function parseJsonOrThrow<T>(response: Response, fallbackMessage: string): Promise<T> {
  if (response.ok) {
    if (response.status === 204) {
      return undefined as T;
    }
    return (await response.json()) as T;
  }

  let payload: ApiErrorPayload | null = null;
  try {
    payload = (await response.json()) as ApiErrorPayload;
  } catch {
    payload = null;
  }

  throw new GroupsApiError({
    status: payload?.status ?? response.status,
    error: payload?.error ?? response.statusText ?? 'ERROR',
    message: payload?.message || fallbackMessage,
    path: payload?.path,
    fieldErrors: payload?.fieldErrors,
  });
}

export interface GroupsClient {
  listGroups(params?: ListGroupsParams): Promise<PagedResponseDto<GroupDto>>;
  /** People in my groups and my friends; {@code alsoNamed} adds others by id, such as whom I have a chat with. */
  listContacts(alsoNamed?: readonly string[]): Promise<ContactDto[]>;
  getGroup(groupId: string): Promise<GroupDto>;
  createGroup(request: CreateGroupRequest): Promise<GroupDto>;
  updateGroup(groupId: string, request: UpdateGroupRequest): Promise<GroupDto>;
  updateGroupAvatar(groupId: string, avatarUrl: string | null): Promise<GroupDto>;
  deleteGroupAvatar(groupId: string): Promise<GroupDto>;
  deleteGroup(groupId: string): Promise<void>;
  listGroupMembers(groupId: string): Promise<GroupMemberDto[]>;
  removeMember(groupId: string, userId: string): Promise<void>;
  transferOwnership(groupId: string, newOwnerId: string): Promise<GroupDto>;
  leaveGroup(groupId: string): Promise<void>;
  getGroupPermissions(groupId: string): Promise<GroupPermissionsDto>;
  updateGroupPermissions(
    groupId: string,
    request: UpdateGroupPermissionsRequest,
  ): Promise<GroupPermissionsDto>;
  listBans(groupId: string): Promise<GroupBanDto[]>;
  banMember(groupId: string, userId: string, reason?: string): Promise<GroupBanDto>;
  unbanMember(groupId: string, userId: string): Promise<void>;
  listJoinRequests(groupId: string): Promise<GroupJoinRequestDto[]>;
  approveJoinRequest(groupId: string, requestId: string): Promise<GroupJoinRequestDto>;
  rejectJoinRequest(groupId: string, requestId: string): Promise<GroupJoinRequestDto>;
  muteMember(groupId: string, userId: string, request: MuteMemberRequest): Promise<GroupMemberDto>;
  unmuteMember(groupId: string, userId: string): Promise<void>;
  /** Only the groups you muted or archived. */
  listGroupSettings(): Promise<GroupSettingsDto[]>;
  updateGroupSettings(
    groupId: string,
    change: Partial<Pick<GroupSettingsDto, 'muted' | 'archived'>>,
  ): Promise<GroupSettingsDto>;
  listGroupInvites(
    groupId: string,
    page?: number,
    size?: number,
    status?: InviteStatus,
  ): Promise<PagedResponseDto<InviteDto>>;
  listMyInvites(
    page?: number,
    size?: number,
    status?: InviteStatus,
  ): Promise<PagedResponseDto<InviteDto>>;
  createInvite(groupId: string, request: CreateInviteRequest): Promise<InviteDto>;
  cancelInvite(groupId: string, inviteId: string): Promise<InviteDto>;
  previewInvite(token: string): Promise<InvitePreviewDto>;
  acceptInvite(tokenOrId: string): Promise<InviteDto>;
  declineInvite(tokenOrId: string): Promise<InviteDto>;
}

export function createGroupsClient(
  authorizedFetch: AuthorizedFetch,
  apiBaseUrl: string,
): GroupsClient {
  const root = resolveGroupsGatewayRoot(apiBaseUrl);

  return {
    async listGroups(params = {}) {
      const searchParams = new URLSearchParams();
      if (params.page !== undefined) searchParams.set('page', String(params.page));
      if (params.size !== undefined) searchParams.set('size', String(params.size));
      if (params.sortBy) searchParams.set('sortBy', params.sortBy);
      if (params.sortDir) searchParams.set('sortDir', params.sortDir);
      if (params.search && params.search.trim()) searchParams.set('search', params.search.trim());
      const query = searchParams.toString();
      const response = await authorizedFetch(`${root}/api/groups${query ? `?${query}` : ''}`);
      return parseJsonOrThrow<PagedResponseDto<GroupDto>>(response, 'Unable to load groups.');
    },

    async listContacts(alsoNamed = []) {
      const response = await authorizedFetch(`${root}/api/groups/contacts`);
      const contacts = await parseJsonOrThrow<ContactDto[]>(response, 'Unable to load contacts.');
      const missing = [...new Set(alsoNamed)].filter((id) => id && !contacts.some((contact) => contact.userId === id));
      if (missing.length === 0 || !isFlagOn('FEATURE_FRIENDS')) return contacts;
      const others = await createFriendsClient(authorizedFetch).access(missing).catch(() => []);
      return [
        ...contacts,
        ...others.map(({ userId, displayName }) => ({
          userId, displayName, sharedGroupCount: 0, primarySharedGroupId: null, primarySharedGroupName: null,
        })),
      ];
    },

    async getGroup(groupId) {
      const response = await authorizedFetch(`${root}/api/groups/${encodeURIComponent(groupId)}`);
      return parseJsonOrThrow<GroupDto>(response, 'Unable to load group details.');
    },

    async createGroup(request) {
      const response = await authorizedFetch(`${root}/api/groups`, {
        method: 'POST',
        body: JSON.stringify({
          name: request.name.trim(),
          ...(request.description?.trim() ? { description: request.description.trim() } : {}),
        }),
      });
      return parseJsonOrThrow<GroupDto>(response, 'Unable to create group.');
    },

    async updateGroup(groupId, request) {
      const response = await authorizedFetch(`${root}/api/groups/${encodeURIComponent(groupId)}`, {
        method: 'PUT',
        body: JSON.stringify({
          name: request.name?.trim(),
          description: request.description?.trim() ?? '',
        }),
      });
      return parseJsonOrThrow<GroupDto>(response, 'Unable to update group.');
    },

    async updateGroupAvatar(groupId, avatarUrl) {
      const response = await authorizedFetch(`${root}/api/groups/${encodeURIComponent(groupId)}/avatar`, {
        method: 'PUT',
        body: JSON.stringify({ avatarUrl }),
      });
      return parseJsonOrThrow<GroupDto>(response, 'Unable to update group photo.');
    },

    async deleteGroupAvatar(groupId) {
      const response = await authorizedFetch(`${root}/api/groups/${encodeURIComponent(groupId)}/avatar`, {
        method: 'DELETE',
      });
      return parseJsonOrThrow<GroupDto>(response, 'Unable to remove group photo.');
    },

    async deleteGroup(groupId) {
      const response = await authorizedFetch(`${root}/api/groups/${encodeURIComponent(groupId)}`, {
        method: 'DELETE',
      });
      return parseJsonOrThrow<void>(response, 'Unable to delete group.');
    },

    async listGroupMembers(groupId) {
      const response = await authorizedFetch(`${root}/api/groups/${encodeURIComponent(groupId)}/members`);
      const data = await parseJsonOrThrow<GroupMemberDto[] | PagedResponseDto<GroupMemberDto>>(
        response,
        'Unable to load members.',
      );
      return Array.isArray(data) ? data : data.content;
    },

    async removeMember(groupId, userId) {
      const response = await authorizedFetch(
        `${root}/api/groups/${encodeURIComponent(groupId)}/members/${encodeURIComponent(userId)}`,
        { method: 'DELETE' },
      );
      return parseJsonOrThrow<void>(response, 'Unable to remove member.');
    },

    async transferOwnership(groupId, newOwnerId) {
      const response = await authorizedFetch(
        `${root}/api/groups/${encodeURIComponent(groupId)}/transfer`,
        {
          method: 'POST',
          body: JSON.stringify({ newOwnerId: newOwnerId.trim() }),
        },
      );
      return parseJsonOrThrow<GroupDto>(response, 'Unable to transfer ownership.');
    },

    async leaveGroup(groupId) {
      const response = await authorizedFetch(
        `${root}/api/groups/${encodeURIComponent(groupId)}/leave`,
        { method: 'POST' },
      );
      return parseJsonOrThrow<void>(response, 'Unable to leave group.');
    },

    async getGroupPermissions(groupId) {
      const response = await authorizedFetch(
        `${root}/api/groups/${encodeURIComponent(groupId)}/permissions`,
      );
      return parseJsonOrThrow<GroupPermissionsDto>(response, 'Unable to load group permissions.');
    },

    async updateGroupPermissions(groupId, request) {
      const response = await authorizedFetch(
        `${root}/api/groups/${encodeURIComponent(groupId)}/permissions`,
        {
          method: 'PATCH',
          body: JSON.stringify(request),
        },
      );
      return parseJsonOrThrow<GroupPermissionsDto>(response, 'Unable to update group permissions.');
    },

    async listBans(groupId) {
      const response = await authorizedFetch(`${root}/api/groups/${encodeURIComponent(groupId)}/bans`);
      return parseJsonOrThrow<GroupBanDto[]>(response, 'Unable to load banned members.');
    },

    async banMember(groupId, userId, reason) {
      const response = await authorizedFetch(
        `${root}/api/groups/${encodeURIComponent(groupId)}/bans/${encodeURIComponent(userId)}`,
        {
          method: 'POST',
          body: JSON.stringify(reason?.trim() ? { reason: reason.trim() } : {}),
        },
      );
      return parseJsonOrThrow<GroupBanDto>(response, 'Unable to ban member.');
    },

    async unbanMember(groupId, userId) {
      const response = await authorizedFetch(
        `${root}/api/groups/${encodeURIComponent(groupId)}/bans/${encodeURIComponent(userId)}`,
        { method: 'DELETE' },
      );
      return parseJsonOrThrow<void>(response, 'Unable to unban member.');
    },

    async listJoinRequests(groupId) {
      const response = await authorizedFetch(`${root}/api/groups/${encodeURIComponent(groupId)}/join-requests`);
      return parseJsonOrThrow<GroupJoinRequestDto[]>(response, 'Unable to load join requests.');
    },

    async approveJoinRequest(groupId, requestId) {
      const response = await authorizedFetch(
        `${root}/api/groups/${encodeURIComponent(groupId)}/join-requests/${encodeURIComponent(requestId)}/approve`,
        { method: 'POST' },
      );
      return parseJsonOrThrow<GroupJoinRequestDto>(response, 'Unable to approve join request.');
    },

    async rejectJoinRequest(groupId, requestId) {
      const response = await authorizedFetch(
        `${root}/api/groups/${encodeURIComponent(groupId)}/join-requests/${encodeURIComponent(requestId)}/reject`,
        { method: 'POST' },
      );
      return parseJsonOrThrow<GroupJoinRequestDto>(response, 'Unable to reject join request.');
    },

    async muteMember(groupId, userId, request) {
      const response = await authorizedFetch(
        `${root}/api/groups/${encodeURIComponent(groupId)}/members/${encodeURIComponent(userId)}/mute`,
        {
          method: 'POST',
          body: JSON.stringify(request),
        },
      );
      return parseJsonOrThrow<GroupMemberDto>(response, 'Unable to mute member.');
    },

    async unmuteMember(groupId, userId) {
      const response = await authorizedFetch(
        `${root}/api/groups/${encodeURIComponent(groupId)}/members/${encodeURIComponent(userId)}/mute`,
        { method: 'DELETE' },
      );
      return parseJsonOrThrow<void>(response, 'Unable to unmute member.');
    },

    async listGroupSettings() {
      const response = await authorizedFetch(`${root}/api/groups/settings`);
      return parseJsonOrThrow<GroupSettingsDto[]>(response, 'Unable to load muted and archived groups.');
    },

    async updateGroupSettings(groupId, change) {
      const response = await authorizedFetch(`${root}/api/groups/${encodeURIComponent(groupId)}/settings`, {
        method: 'PATCH',
        body: JSON.stringify(change),
      });
      return parseJsonOrThrow<GroupSettingsDto>(response, 'Unable to change this group.');
    },

    async listGroupInvites(groupId, page = 0, size = 20, status) {
      const searchParams = new URLSearchParams({
        page: String(page),
        size: String(size),
      });
      if (status) {
        searchParams.set('status', status);
      }
      const response = await authorizedFetch(
        `${root}/api/groups/${encodeURIComponent(groupId)}/invites?${searchParams.toString()}`,
      );
      return parseJsonOrThrow<PagedResponseDto<InviteDto>>(response, 'Unable to load group invites.');
    },

    async listMyInvites(page = 0, size = 20, status) {
      const searchParams = new URLSearchParams({
        page: String(page),
        size: String(size),
      });
      if (status) {
        searchParams.set('status', status);
      }
      const response = await authorizedFetch(`${root}/api/invites?${searchParams.toString()}`);
      return parseJsonOrThrow<PagedResponseDto<InviteDto>>(response, 'Unable to load your invites.');
    },

    async createInvite(groupId, request) {
      const response = await authorizedFetch(
        `${root}/api/groups/${encodeURIComponent(groupId)}/invites`,
        {
          method: 'POST',
          body: JSON.stringify({
            channel: request.channel,
            ...(request.contact?.trim() ? { contact: request.contact.trim() } : {}),
            ...(request.inviteeUserId ? { inviteeUserId: request.inviteeUserId } : {}),
            ...(request.expiresInHours !== undefined ? { expiresInHours: request.expiresInHours } : {}),
          }),
        },
      );
      return parseJsonOrThrow<InviteDto>(response, 'Unable to create invite.');
    },

    async cancelInvite(groupId, inviteId) {
      const response = await authorizedFetch(
        `${root}/api/groups/${encodeURIComponent(groupId)}/invites/${encodeURIComponent(inviteId)}`,
        { method: 'DELETE' },
      );
      return parseJsonOrThrow<InviteDto>(response, 'Unable to revoke invite.');
    },

    async previewInvite(token) {
      // The gateway protects /api/invites/*, so the preview needs the bearer token too.
      const response = await authorizedFetch(`${root}/api/invites/${encodeURIComponent(token.trim())}`, {
        headers: { Accept: 'application/json' },
      });
      return parseJsonOrThrow<InvitePreviewDto>(response, 'Unable to preview invite.');
    },

    async acceptInvite(tokenOrId) {
      const response = await authorizedFetch(
        `${root}/api/invites/${encodeURIComponent(tokenOrId.trim())}/accept`,
        { method: 'POST' },
      );
      return parseJsonOrThrow<InviteDto>(response, 'Unable to accept invite.');
    },

    async declineInvite(tokenOrId) {
      const response = await authorizedFetch(
        `${root}/api/invites/${encodeURIComponent(tokenOrId.trim())}/decline`,
        { method: 'POST' },
      );
      return parseJsonOrThrow<InviteDto>(response, 'Unable to decline invite.');
    },
  };
}
