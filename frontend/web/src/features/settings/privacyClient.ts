import { parseApiErrorSafe } from '../../shared/auth/authClient.ts';

/** Who sees your online status: everyone who shares a group with you, or nobody. */
export type LastSeenAudience = 'EVERYONE' | 'NOBODY';

/** {@code GET /api/v1/users/me/sessions}: one per sign-in that is still active, last used first. */
export interface SessionDto {
  id: string;
  /** What the browser called itself; null for sign-ins from before this was kept. */
  userAgent: string | null;
  createdAt: string;
  lastUsedAt: string;
  current: boolean;
}

type AuthorizedFetch = (path: string, init?: RequestInit) => Promise<Response>;

export function createPrivacyClient(authorizedFetch: AuthorizedFetch) {
  const request = async (path: string, fallback: string, init?: RequestInit): Promise<Response> => {
    const response = await authorizedFetch(path, init);
    if (response.ok) return response;
    throw new Error((await parseApiErrorSafe(response))?.message || fallback);
  };
  return {
    async getLastSeen(): Promise<LastSeenAudience> {
      const response = await request('/chat/privacy', 'Unable to load who sees your last seen.');
      return ((await response.json()) as { lastSeen: LastSeenAudience }).lastSeen;
    },
    async setLastSeen(lastSeen: LastSeenAudience): Promise<void> {
      await request('/chat/privacy', 'Unable to save who sees your last seen.', {
        method: 'PUT',
        body: JSON.stringify({ lastSeen }),
      });
    },
    async listSessions(): Promise<SessionDto[]> {
      return (await (await request('/users/me/sessions', 'Unable to load your devices.')).json()) as SessionDto[];
    },
    async endSession(id: string): Promise<void> {
      await request(`/users/me/sessions/${encodeURIComponent(id)}`, 'Unable to sign that device out.', { method: 'DELETE' });
    },
    async endOtherSessions(): Promise<void> {
      await request('/users/me/sessions', 'Unable to sign the other devices out.', { method: 'DELETE' });
    },
  };
}
