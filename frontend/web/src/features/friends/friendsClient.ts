import { parseApiErrorSafe } from '../../shared/auth/authClient.ts';
import type {
  FriendAccessDto,
  FriendDto,
  FriendRequestDto,
  FriendRequestTarget,
  FriendSuggestionDto,
  PrivacySettingsDto,
} from './types.ts';

type AuthorizedFetch = (path: string, init?: RequestInit) => Promise<Response>;

/** The most people the server answers for at once. */
const ACCESS_IDS = 200;

export function createFriendsClient(authorizedFetch: AuthorizedFetch) {
  const request = async (path: string, fallback: string, init?: RequestInit): Promise<Response> => {
    const response = await authorizedFetch(path, init);
    if (response.ok) return response;
    throw new Error((await parseApiErrorSafe(response))?.message || fallback);
  };
  const read = async <T>(path: string, fallback: string, init?: RequestInit) =>
    (await (await request(path, fallback, init)).json()) as T;

  return {
    listFriends: (query = '') =>
      read<FriendDto[]>(
        query.trim() ? `/friends?q=${encodeURIComponent(query.trim())}` : '/friends',
        'Could not load your friends.',
      ),
    listRequests: (direction: 'incoming' | 'outgoing') =>
      read<FriendRequestDto[]>(`/friends/requests?direction=${direction}`, 'Could not load your friend requests.'),
    listSuggestions: () => read<FriendSuggestionDto[]>('/friends/suggestions', 'Could not load people you may know.'),
    /** ACCEPTED when they had asked already. */
    async sendRequest(target: FriendRequestTarget): Promise<'SENT' | 'ACCEPTED'> {
      const answer = await read<{ status: 'SENT' | 'ACCEPTED' }>('/friends/requests', 'Could not send the request.', {
        method: 'POST',
        body: JSON.stringify(target),
      });
      return answer.status;
    },
    async accept(requestId: string): Promise<void> {
      await request(`/friends/requests/${encodeURIComponent(requestId)}/accept`, 'Could not accept the request.', { method: 'POST' });
    },
    async decline(requestId: string): Promise<void> {
      await request(`/friends/requests/${encodeURIComponent(requestId)}/decline`, 'Could not decline the request.', { method: 'POST' });
    },
    async cancel(requestId: string): Promise<void> {
      await request(`/friends/requests/${encodeURIComponent(requestId)}`, 'Could not cancel the request.', { method: 'DELETE' });
    },
    async remove(userId: string): Promise<void> {
      await request(`/friends/${encodeURIComponent(userId)}`, 'Could not remove this friend.', { method: 'DELETE' });
    },
    async access(userIds: readonly string[]): Promise<FriendAccessDto[]> {
      const parts: Promise<FriendAccessDto[]>[] = [];
      for (let from = 0; from < userIds.length; from += ACCESS_IDS) {
        const ids = userIds.slice(from, from + ACCESS_IDS).map(encodeURIComponent).join(',');
        parts.push(read<FriendAccessDto[]>(`/friends/access?userIds=${ids}`, 'Could not check who you can contact.'));
      }
      return (await Promise.all(parts)).flat();
    },
    async onboardingDone(): Promise<boolean> {
      return (await read<{ done: boolean }>('/friends/onboarding', 'Could not load your account.')).done;
    },
    async finishOnboarding(): Promise<void> {
      await request('/friends/onboarding', 'Could not save this.', { method: 'PUT' });
    },
    getPrivacy: () => read<PrivacySettingsDto>('/users/me/privacy', 'Could not load who can contact you.'),
    savePrivacy: (change: Partial<PrivacySettingsDto>) =>
      read<PrivacySettingsDto>('/users/me/privacy', 'Could not save this.', { method: 'PUT', body: JSON.stringify(change) }),
  };
}

export type FriendsClient = ReturnType<typeof createFriendsClient>;
