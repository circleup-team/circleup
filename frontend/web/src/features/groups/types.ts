import type { ApiErrorPayload } from '../../shared/auth/index.ts';

export type GroupRole = 'OWNER' | 'ADMIN' | 'MEMBER';
export type InviteChannel = 'LINK' | 'EMAIL' | 'PHONE';
export type InviteStatus = 'PENDING' | 'ACCEPTED' | 'DECLINED' | 'REVOKED' | 'EXPIRED';

export interface GroupDto {
  id: string;
  name: string;
  ownerId: string;
  description: string | null;
  metadata: Record<string, unknown>;
  memberCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface GroupMemberDto {
  groupId: string;
  userId: string;
  role: GroupRole;
  displayName?: string | null;
  /** Address of the member's profile photo; absent without one. */
  avatarUrl?: string | null;
  joinedAt?: string | null;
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
