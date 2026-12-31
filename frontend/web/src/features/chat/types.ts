import type { ApiErrorPayload } from '../../shared/auth/index.ts';

/**
 * TEXT from a member, SYSTEM from CircleUp itself (e.g. "Video call started"), POLL, or a card about
 * something another service owns. Each has its own component in {@code cards/}.
 */
export const CHAT_MESSAGE_TYPES = [
  'TEXT', 'PHOTO', 'VOICE', 'FILE', 'POLL', 'EXPENSE', 'EVENT', 'LOCATION', 'PAYMENT', 'CALL', 'SYSTEM',
] as const;
export type ChatMessageType = (typeof CHAT_MESSAGE_TYPES)[number];

export type ChatAttachmentKind = 'IMAGE' | 'FILE' | 'VOICE';

/** Uploaded photo, file or voice message metadata stored on a chat message. */
export interface ChatAttachmentDto {
  attachmentId: string;
  kind: ChatAttachmentKind;
  fileName: string;
  contentType: string;
  sizeBytes: number;
  url: string;
  thumbnailUrl?: string | null;
  /** How long a voice message is; absent on the others. */
  durationMs?: number;
  /** True when this photo or video may be opened only once per recipient. */
  viewOnce?: boolean;
  /** True when the signed-in recipient has already opened this one-time media. */
  viewedByMe?: boolean;
  /** Client-only E2EE attachment decryption metadata (never sent in plaintext to the server). */
  e2eeKeyB64?: string;
  e2eeIvB64?: string;
  e2eeSha256B64?: string;
  e2eeThumbIvB64?: string | null;
}

export interface PollOptionDto {
  id: string;
  label: string;
  voteCount: number;
  votedByMe: boolean;
}

export interface PollDto {
  messageId: string;
  question: string;
  allowMultiple: boolean;
  closed: boolean;
  options: PollOptionDto[];
  totalVotes: number;
}

export interface CreatePollRequest {
  question: string;
  options: string[];
  allowMultiple: boolean;
  clientMessageId?: string;
}

/** How long a pin lasts, as Chat Service takes it. */
export type PinDuration = '24h' | '7d' | 'always';

/** How a call between two people went; the message's sender is who called. */
export interface CallInfoDto {
  video: boolean;
  outcome: 'ANSWERED' | 'MISSED' | 'DECLINED' | 'CANCELLED';
  durationSeconds: number;
}

/** A message as Chat Service returns it. */
export interface ChatMessageDto {
  messageId: string;
  groupId: string;
  /** null for a SYSTEM message */
  senderId: string | null;
  type: ChatMessageType;
  /** null once the message is deleted (or for an attachment without a caption); the preview of a card */
  body: string | null;
  createdAt: string;
  deleted: boolean;
  /** What a card is about, in the service that owns it; absent on other messages and once deleted. */
  referenceId?: string;
  /** The message this one answers; absent when it answers none. */
  replyTo?: QuotedMessageDto;
  /** Absent when there are none. */
  reactions?: ReactionDto[];
  /** Present on POLL messages unless deleted. */
  poll?: PollDto;
  /** Timestamp when the sender last edited this message. */
  editedAt?: string | null;
  /** Source group ID when forwarded from another chat. */
  forwardedFromGroupId?: string | null;
  /** Source message ID when forwarded from another chat. */
  forwardedFromMessageId?: string | null;
  /** Timestamp when pinned in the group. */
  pinnedAt?: string | null;
  /** User ID who pinned this message. */
  pinnedBy?: string | null;
  /** When the pin ends by itself; not there for a pin that stays. */
  pinnedUntil?: string | null;
  /** Uploaded photo or file metadata; absent on text/system/card-only or deleted messages. */
  attachment?: ChatAttachmentDto | null;
  /** Only on a CALL. */
  call?: CallInfoDto;
  /** End-to-end encryption metadata (1 = RFC 9420 MLS). */
  e2eeVersion?: number | null;
  e2eeEpoch?: number | null;
  e2eeCiphertext?: string | null;
  e2eeSenderDeviceId?: string | null;
  /** Client-only marker when ciphertext could not be decrypted yet on this device. */
  e2eeUndecryptable?: boolean;
}

/** One emoji on a message and who chose it. */
export interface ReactionDto {
  emoji: string;
  userIds: string[];
}

/** The start of a message that a reply answers. */
export interface QuotedMessageDto {
  messageId: string;
  senderId: string | null;
  body: string | null;
  deleted: boolean;
}

/** {@code GET /api/v1/groups/{groupId}/messages}: oldest first. */
export interface ChatHistoryDto {
  items: ChatMessageDto[];
  hasMore: boolean;
  /** Pass as {@code before} for the page of older messages. */
  nextBefore: string | null;
}

/** {@code GET .../messages/search}: newest first. */
export interface ChatSearchDto {
  items: ChatMessageDto[];
  hasMore: boolean;
  /** Pass as {@code before} for older matches. */
  nextBefore: string | null;
}

/** What the profile of a chat lists. */
export type SharedKind = 'MEDIA' | 'FILES' | 'AUDIO' | 'LINKS';

/** {@code GET .../messages/unread} and {@code PUT .../messages/read}. */
export interface ChatUnreadDto {
  groupId: string;
  unreadCount: number;
  lastReadMessageId: string | null;
}

/** {@code GET .../messages/reads}: every other current member, null if they have not read yet. */
export interface ChatReadsDto {
  groupId: string;
  members: { userId: string; lastReadAt: string | null }[];
}

/** {@code GET /api/v1/groups/{groupId}/presence}: every current member. */
export interface GroupPresenceDto {
  groupId: string;
  members: MemberPresenceDto[];
}

export interface MemberPresenceDto {
  userId: string;
  online: boolean;
  /** null if they were not seen in the last 90 days */
  lastSeenAt: string | null;
  /** They show it to nobody; the other fields then say nothing. */
  hidden?: boolean;
}

/** One 1:1 personal conversation from {@code /api/v1/chats/direct}. */
export interface DirectChatDto {
  conversationId: string;
  peerUserId: string;
  createdAt: string;
  canSend: boolean;
  readOnlyReason?: string | null;
  /** The user gets no notifications of this chat. */
  muted?: boolean;
}

/** {@code GET /api/v1/chat/rules/effective}: R-CHAT-1 to R-CHAT-4 for the signed-in user. */
export interface EffectiveChatRulesDto {
  chatEnabled: boolean;
  maxMessageLength: number;
  maxMessagesPerMinute: number;
  directMessagesEnabled?: boolean;
}

/** A new, edited, pinned, unpinned, or deleted message in a followed chat, from {@code /ws/chat}. */
export interface ChatEventFrame {
  type: 'MESSAGE' | 'DELETED' | 'MESSAGE_EDITED' | 'MESSAGE_PINNED' | 'MESSAGE_UNPINNED';
  groupId: string;
  message: ChatMessageDto;
}

/** A member has read everything up to {@code lastReadAt}. */
export interface ChatReadFrame {
  type: 'READ';
  groupId: string;
  userId: string;
  lastReadAt: string;
}

/** What someone is actively composing in a chat. */
export type ChatTypingActivity = 'typing' | 'recording';

/** A member is writing or recording; sent again every few seconds while they do. */
export interface ChatTypingFrame {
  type: 'TYPING';
  groupId: string;
  userId: string;
  activity?: ChatTypingActivity;
  active?: boolean;
}

/** A member's emoji on a message now; without {@code emoji} they took it off. */
export interface ChatReactionFrame {
  type: 'REACTION';
  groupId: string;
  messageId: string;
  userId: string;
  emoji?: string;
}

/** Live poll vote counts updated after a member votes or clears their vote. */
export interface ChatPollUpdatedFrame {
  type: 'POLL_UPDATED';
  groupId: string;
  messageId: string;
  userId?: string;
  poll: PollDto;
  selectedOptionIds?: string[];
}

/** Live per-group capability, mute status, slow-mode cooldown, and stacked queue. */
export interface SlowModeQueueDto {
  queueId: string;
  groupId: string;
  senderId: string;
  body?: string | null;
  replyToId?: string | null;
  attachmentId?: string | null;
  attachmentKind?: ChatAttachmentKind | null;
  attachmentFileName?: string | null;
  attachmentContentType?: string | null;
  attachmentSizeBytes?: number | null;
  attachmentDurationMs?: number | null;
  attachmentViewOnce?: boolean | null;
  scheduledReleaseAt: string;
  createdAt: string;
  position: number;
}

export interface ChatAccessDto {
  groupId: string;
  isOwner: boolean;
  role: string;
  chatMuted: boolean;
  mutedUntil?: string | null;
  sendMessagesMode: 'EVERYONE' | 'OWNER_ONLY';
  allowMemberMedia: boolean;
  allowMemberFiles: boolean;
  allowMemberVoice: boolean;
  allowMemberPolls: boolean;
  slowModeSeconds: number;
  canSend: boolean;
  nextAllowedAt?: string | null;
  remainingSeconds: number;
  frozen: boolean;
  queuedMessages: SlowModeQueueDto[];
}

export interface ChatQueueUpdatedFrame {
  type: 'QUEUE_UPDATED';
  groupId: string;
  userId?: string;
}

/** Private sender-only sync event when the signed-in user opens a one-time photo or video. */
export interface ChatViewOnceOpenedFrame {
  type: 'VIEW_ONCE_OPENED';
  groupId: string;
  messageId: string;
  userId?: string;
  lastReadAt?: string;
}

/** MLS group state change broadcast so active clients apply the Commit/Welcome immediately. */
export interface ChatE2eeEventFrame {
  type: 'E2EE_COMMIT' | 'E2EE_WELCOME';
  groupId: string;
  userId?: string;
  e2eeEpoch?: number;
  e2eeSeq?: number;
  targetDeviceId?: string;
}

/** The service that owns this type of card has new data for this group. */
export interface ChatCardsChangedFrame {
  type: 'CARDS_CHANGED';
  groupId: string;
  cardType: ChatMessageType;
}

/** Everything {@code /ws/chat} sends. */
export type ChatServerFrame =
  | ChatEventFrame
  | ChatReadFrame
  | ChatTypingFrame
  | ChatReactionFrame
  | ChatPollUpdatedFrame
  | ChatCardsChangedFrame
  | ChatQueueUpdatedFrame
  | ChatViewOnceOpenedFrame
  | ChatE2eeEventFrame
  | { type: 'SUBSCRIBED' | 'UNSUBSCRIBED'; groupId: string }
  | { type: 'PONG' }
  | { type: 'ERROR'; groupId?: string; message: string };

export type ChatSocketStatus = 'connecting' | 'live' | 'reconnecting' | 'offline';

export class ChatApiError extends Error {
  readonly status: number;
  readonly error: string;

  constructor(payload: ApiErrorPayload) {
    super(payload.message || 'Chat request failed');
    this.name = 'ChatApiError';
    this.status = payload.status;
    this.error = payload.error;
  }
}
