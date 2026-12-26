import type { ApiErrorPayload } from '../../shared/auth/index.ts';

export interface BlockedUserDto {
  userId: string;
  displayName: string;
  blockedAt: string;
  avatarUrl?: string | null;
}

export interface BlockStatusDto {
  blockedByMe: boolean;
}

export class BlocksApiError extends Error {
  readonly status: number;
  readonly error: string;
  readonly path?: string;

  constructor(payload: ApiErrorPayload) {
    super(payload.message || payload.error || 'Request failed');
    this.name = 'BlocksApiError';
    this.status = payload.status;
    this.error = payload.error;
    this.path = payload.path;
  }
}
