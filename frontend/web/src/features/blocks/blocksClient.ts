import type { ApiErrorPayload } from '../../shared/auth/index.ts';
import type { AuthorizedFetch } from '../groups/groupsClient.ts';
import { BlocksApiError, type BlockStatusDto, type BlockedUserDto } from './types.ts';

function resolveGatewayRoot(apiBaseUrl: string): string {
  const trimmed = apiBaseUrl.trim().replace(/\/+$/, '');
  return trimmed.replace(/\/api\/v1$/i, '');
}

async function parseJsonOrThrow<T>(response: Response, fallbackMessage: string): Promise<T> {
  if (response.ok) {
    if (response.status === 204) return undefined as T;
    return (await response.json()) as T;
  }
  let payload: ApiErrorPayload | null = null;
  try {
    payload = (await response.json()) as ApiErrorPayload;
  } catch {
    payload = null;
  }
  throw new BlocksApiError({
    status: payload?.status ?? response.status,
    error: payload?.error ?? response.statusText ?? 'ERROR',
    message: payload?.message || fallbackMessage,
    path: payload?.path,
  });
}

export interface BlocksClient {
  listBlockedUsers(): Promise<BlockedUserDto[]>;
  getBlockStatus(targetUserId: string): Promise<BlockStatusDto>;
  blockUser(targetUserId: string): Promise<BlockStatusDto>;
  unblockUser(targetUserId: string): Promise<BlockStatusDto>;
}

export function createBlocksClient(authorizedFetch: AuthorizedFetch, apiBaseUrl: string): BlocksClient {
  const base = `${resolveGatewayRoot(apiBaseUrl)}/api/v1/blocks`;
  return {
    async listBlockedUsers() {
      const response = await authorizedFetch(base);
      return parseJsonOrThrow<BlockedUserDto[]>(response, 'Could not load blocked users.');
    },
    async getBlockStatus(targetUserId: string) {
      const response = await authorizedFetch(`${base}/${encodeURIComponent(targetUserId)}/status`);
      return parseJsonOrThrow<BlockStatusDto>(response, 'Could not check block status.');
    },
    async blockUser(targetUserId: string) {
      const response = await authorizedFetch(`${base}/${encodeURIComponent(targetUserId)}`, { method: 'POST' });
      return parseJsonOrThrow<BlockStatusDto>(response, 'Could not block this user.');
    },
    async unblockUser(targetUserId: string) {
      const response = await authorizedFetch(`${base}/${encodeURIComponent(targetUserId)}`, { method: 'DELETE' });
      return parseJsonOrThrow<BlockStatusDto>(response, 'Could not unblock this user.');
    },
  };
}
