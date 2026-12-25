import type { ApiErrorPayload } from '../../shared/auth/index.ts';

/** TEXT from a member, SYSTEM from CircleUp itself, or IMAGE/FILE with an attachment. */
export type ChatMessageType = 'TEXT' | 'SYSTEM' | 'IMAGE' | 'FILE';

export type ChatAttachmentKind = 'IMAGE' | 'FILE';

/** Uploaded photo or file metadata stored on a chat message. */
export interface ChatAttachmentDto {
  attachmentId: string;
  kind: ChatAttachmentKind;
  fileName: string;
  contentType: string;
  sizeBytes: number;
  url: string;
  thumbnailUrl?: string | null;
}

/** A message as Chat Service returns it. */
export interface ChatMessageDto {
  messageId: string;
  groupId: string;
  /** null for a SYSTEM message */
  senderId: string | null;
  type: ChatMessageType;
  /** null once the message is deleted (or for an attachment without a caption) */
  body: string | null;
  createdAt: string;
  deleted: boolean;
  /** The message this one answers; absent when it answers none. */
  replyTo?: QuotedMessageDto;
  /** Absent when there are none. */
  reactions?: ReactionDto[];
  /** Absent on text/system or deleted messages. */
  attachment?: ChatAttachmentDto | null;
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
}

/** {@code GET /api/v1/chat/rules/effective}: R-CHAT-1 to R-CHAT-3 for the signed-in user. */
export interface EffectiveChatRulesDto {
  chatEnabled: boolean;
  maxMessageLength: number;
  maxMessagesPerMinute: number;
}

/** A new or deleted message in a followed chat, from {@code /ws/chat}. */
export interface ChatEventFrame {
  type: 'MESSAGE' | 'DELETED';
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

/** A member is writing; sent again every few seconds while they do. */
export interface ChatTypingFrame {
  type: 'TYPING';
  groupId: string;
  userId: string;
}

/** A member's emoji on a message now; without {@code emoji} they took it off. */
export interface ChatReactionFrame {
  type: 'REACTION';
  groupId: string;
  messageId: string;
  userId: string;
  emoji?: string;
}

/** Everything {@code /ws/chat} sends. */
export type ChatServerFrame =
  | ChatEventFrame
  | ChatReadFrame
  | ChatTypingFrame
  | ChatReactionFrame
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
