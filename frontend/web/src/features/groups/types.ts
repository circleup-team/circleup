import type { ApiErrorPayload } from '../../shared/auth/index.ts';

export type GroupRole = 'OWNER' | 'ADMIN' | 'MEMBER';
export type GroupAccessMode = 'EVERYONE' | 'OWNER_ONLY';
export type SlowModeSeconds = 0 | 5 | 15 | 30 | 60 | 300;
export type InviteChannel = 'LINK' | 'EMAIL' | 'PHONE';
export type InviteStatus = 'PENDING' | 'ACCEPTED' | 'DECLINED' | 'REVOKED' | 'EXPIRED';
export type GroupJoinRequestStatus = 'PENDING' | 'APPROVED' | 'REJECTED';

export interface GroupPermissionsDto {
  groupId: string;
  sendMessagesMode: GroupAccessMode;
  editInfoMode: GroupAccessMode;
  inviteMembersMode: GroupAccessMode;
  approveNewMembers: boolean;
  allowMemberMedia: boolean;
  allowMemberFiles: boolean;
  allowMemberVoice: boolean;
  allowMemberPolls: boolean;
  allowMemberPins: boolean;
  slowModeSeconds: SlowModeSeconds;
}

export type UpdateGroupPermissionsRequest = Partial<Omit<GroupPermissionsDto, 'groupId'>>;

export interface GroupDto {
  id: string;
  name: string;
  ownerId: string;
  description: string | null;
  metadata: Record<string, unknown>;
  memberCount: number;
  createdAt: string;
  updatedAt: string;
  avatarUrl?: string | null;
  permissions?: GroupPermissionsDto;
}

/** How you keep a group in your own list; the other members do not see it. */
export interface GroupSettingsDto {
  groupId: string;
  /** No notifications about new messages; calls, events and payments still notify. */
  muted: boolean;
  /** Under "Archived" instead of in the list. */
  archived: boolean;
}

export interface GroupMemberDto {
  groupId: string;
  userId: string;
  role: GroupRole;
  displayName?: string | null;
  /** Address of the member's profile photo; absent without one. */
  avatarUrl?: string | null;
  joinedAt?: string | null;
  chatMuted?: boolean;
  chatMutedUntil?: string | null;
}

export interface GroupBanDto {
  groupId: string;
  userId: string;
  bannedBy: string;
  reason?: string | null;
  createdAt: string;
  displayName?: string | null;
  avatarUrl?: string | null;
}

export interface GroupJoinRequestDto {
  id: string;
  groupId: string;
  userId: string;
  inviteId?: string | null;
  status: GroupJoinRequestStatus;
  createdAt: string;
  displayName?: string | null;
  avatarUrl?: string | null;
}

export interface MuteMemberRequest {
  durationSeconds?: number | null;
  permanent?: boolean;
}

export interface ContactDto {
  userId: string;
  displayName: string;
  /** 0 for a friend who is in none of my groups. */
  sharedGroupCount: number;
  primarySharedGroupId: string | null;
  primarySharedGroupName: string | null;
}

export interface PagedResponseDto<T> {
  content: T[];
  page: number;
  size: number;
  totalElements: number;
  totalPages: number;
  last: boolean;
}

export interface CreateGroupRequest {
  name: string;
  description?: string;
}

export interface UpdateGroupRequest {
  name?: string;
  description?: string;
}

export interface CreateInviteRequest {
  channel: InviteChannel;
  contact?: string;
  inviteeUserId?: string;
  expiresInHours?: number;
}

export interface InviteDto {
  id: string;
  groupId: string;
  groupName: string;
  invitedBy: string;
  inviteeUserId: string | null;
  inviteeContact: string | null;
  channel: InviteChannel;
  token: string;
  status: InviteStatus;
  expiresAt: string;
  createdAt: string;
  pendingApproval?: boolean;
}

export interface InvitePreviewDto {
  groupId: string;
  groupName: string;
  groupDescription: string | null;
  memberCount: number;
  status: InviteStatus;
  expiresAt: string;
}

export interface ListGroupsParams {
  page?: number;
  size?: number;
  sortBy?: 'updatedAt' | 'createdAt' | 'name';
  sortDir?: 'asc' | 'desc';
  search?: string;
}

export class GroupsApiError extends Error {
  readonly status: number;
  readonly error: string;
  readonly path?: string;
  readonly fieldErrors?: ApiErrorPayload['fieldErrors'];

  constructor(payload: ApiErrorPayload) {
    super(payload.message || 'Group request failed');
    this.name = 'GroupsApiError';
    this.status = payload.status;
    this.error = payload.error;
    this.path = payload.path;
    this.fieldErrors = payload.fieldErrors;
  }
}
