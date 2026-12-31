/** Who may message or call someone. */
export type ContactPolicy = 'EVERYONE' | 'FRIENDS_AND_GROUPS' | 'FRIENDS_ONLY';

/** {@code GET /api/v1/users/me/privacy} */
export interface PrivacySettingsDto {
  dmPolicy: ContactPolicy;
  callPolicy: ContactPolicy;
}

/** {@code GET /api/v1/friends} */
export interface FriendDto {
  userId: string;
  displayName: string;
  avatarUrl?: string | null;
  since: string;
}

/** {@code GET /api/v1/friends/suggestions}: someone in my groups who is no friend yet. */
export interface FriendSuggestionDto {
  userId: string;
  displayName: string;
  avatarUrl?: string | null;
  sharedGroupCount: number;
  sharedGroupName: string;
}

/** {@code GET /api/v1/friends/requests} */
export interface FriendRequestDto {
  id: string;
  direction: 'INCOMING' | 'OUTGOING';
  /** Not there for a request to an address or number: the server does not tell whether somebody uses it. */
  userId?: string | null;
  /** The name, or the address or number the request went to. */
  displayName: string;
  avatarUrl?: string | null;
  createdAt: string;
}

/** {@code GET /api/v1/friends/access}: how I stand with someone, and whether I may message and call them. */
export interface FriendAccessDto {
  userId: string;
  displayName: string;
  avatarUrl?: string | null;
  relation: 'NONE' | 'INCOMING' | 'OUTGOING' | 'FRIEND';
  requestId?: string | null;
  canMessage: boolean;
  canCall: boolean;
  /** One of us blocked the other. */
  blocked: boolean;
}

/** Whom a request goes to. */
export type FriendRequestTarget = { email: string } | { phone: string } | { userId: string };
