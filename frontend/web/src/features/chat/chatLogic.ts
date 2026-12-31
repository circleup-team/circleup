import {
  CHAT_MESSAGE_TYPES,
  type CallInfoDto,
  type ChatMessageDto,
  type ChatMessageType,
  type ChatPollUpdatedFrame,
  type ChatServerFrame,
  type ChatTypingActivity,
  type EffectiveChatRulesDto,
  type PollDto,
  type QuotedMessageDto,
} from './types.ts';
import { BRAND_NAME } from '../../shared/brand.ts';
import { formatClock } from '../../shared/preferences/index.ts';

/** What Chat Service applies when its rules cannot be loaded (the GLOBAL defaults). */
export const DEFAULT_CHAT_RULES: EffectiveChatRulesDto = {
  chatEnabled: true,
  maxMessageLength: 2000,
  maxMessagesPerMinute: 30,
};

/** Characters as Chat Service counts them (R-CHAT-2): an emoji is one, not two UTF-16 units. */
export function characterCount(text: string): number {
  return Array.from(text).length;
}

export type DraftCheck = { ok: true; body: string } | { ok: false; error: string | null };

/**
 * Checks a draft the way Chat Service will: trimmed, not empty and at most {@code maxLength}
 * characters. An empty draft is not an error worth showing, so its error is null.
 */
export function checkDraft(draft: string, maxLength: number): DraftCheck {
  const body = draft.trim();
  if (!body) {
    return { ok: false, error: null };
  }
  const length = characterCount(body);
  if (length > maxLength) {
    return { ok: false, error: `${length - maxLength} characters over the limit of ${maxLength}.` };
  }
  return { ok: true, body };
}

function compareMessages(a: ChatMessageDto, b: ChatMessageDto): number {
  const byTime = Date.parse(a.createdAt) - Date.parse(b.createdAt);
  if (byTime !== 0) return byTime;
  return a.messageId < b.messageId ? -1 : a.messageId > b.messageId ? 1 : 0;
}

/**
 * Adds {@code incoming} to {@code existing}, oldest first, each message once. A message that arrives
 * twice (the send response and its live echo, a reload after reconnecting) keeps the newer copy,
 * and a deletion is never undone by an older copy.
 */
export function mergeMessages(
  existing: readonly ChatMessageDto[],
  incoming: readonly ChatMessageDto[],
): ChatMessageDto[] {
  const byId = new Map<string, ChatMessageDto>();
  for (const message of existing) byId.set(message.messageId, message);
  for (const message of incoming) {
    const previous = byId.get(message.messageId);
    byId.set(message.messageId, previous?.deleted && !message.deleted ? previous : message);
  }
  return [...byId.values()].sort(compareMessages);
}

/** Parses one {@code /ws/chat} frame; null for anything that is not one. */
export function parseChatFrame(raw: unknown): ChatServerFrame | null {
  let value: unknown = raw;
  if (typeof raw === 'string') {
    try {
      value = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (!value || typeof value !== 'object') return null;
  const frame = value as Record<string, unknown>;
  switch (frame.type) {
    case 'MESSAGE':
    case 'DELETED':
    case 'MESSAGE_EDITED':
    case 'MESSAGE_PINNED':
    case 'MESSAGE_UNPINNED': {
      const message = frame.message as Record<string, unknown> | undefined;
      if (
        typeof frame.groupId !== 'string' ||
        !message ||
        typeof message.messageId !== 'string' ||
        typeof message.createdAt !== 'string' ||
        !CHAT_MESSAGE_TYPES.includes(message.type as ChatMessageType)
      ) {
        return null;
      }
      return { type: frame.type, groupId: frame.groupId, message: message as unknown as ChatMessageDto };
    }
    case 'READ':
      return typeof frame.groupId === 'string' && typeof frame.userId === 'string' && typeof frame.lastReadAt === 'string'
        ? { type: 'READ', groupId: frame.groupId, userId: frame.userId, lastReadAt: frame.lastReadAt }
        : null;
    case 'TYPING':
      return typeof frame.groupId === 'string' && typeof frame.userId === 'string'
        ? {
            type: 'TYPING',
            groupId: frame.groupId,
            userId: frame.userId,
            ...(frame.activity === 'recording' || frame.activity === 'typing' ? { activity: frame.activity } : {}),
            ...(typeof frame.active === 'boolean' ? { active: frame.active } : {}),
          }
        : null;
    case 'REACTION':
      return typeof frame.groupId === 'string' && typeof frame.messageId === 'string' && typeof frame.userId === 'string'
        ? {
            type: 'REACTION',
            groupId: frame.groupId,
            messageId: frame.messageId,
            userId: frame.userId,
            emoji: typeof frame.emoji === 'string' ? frame.emoji : undefined,
          }
        : null;
    case 'POLL_UPDATED': {
      const poll = frame.poll as Record<string, unknown> | undefined;
      if (
        typeof frame.groupId !== 'string' ||
        typeof frame.messageId !== 'string' ||
        !poll ||
        !Array.isArray(poll.options)
      ) {
        return null;
      }
      return {
        type: 'POLL_UPDATED',
        groupId: frame.groupId,
        messageId: frame.messageId,
        userId: typeof frame.userId === 'string' ? frame.userId : undefined,
        poll: poll as unknown as PollDto,
        selectedOptionIds: Array.isArray(frame.selectedOptionIds)
          ? frame.selectedOptionIds.filter((id): id is string => typeof id === 'string')
          : undefined,
      };
    }
    case 'CARDS_CHANGED':
      return typeof frame.groupId === 'string' && CHAT_MESSAGE_TYPES.includes(frame.cardType as ChatMessageType)
        ? { type: 'CARDS_CHANGED', groupId: frame.groupId, cardType: frame.cardType as ChatMessageType }
        : null;
    case 'QUEUE_UPDATED':
      return typeof frame.groupId === 'string'
        ? {
            type: 'QUEUE_UPDATED',
            groupId: frame.groupId,
            userId: typeof frame.userId === 'string' ? frame.userId : undefined,
          }
        : null;
    case 'VIEW_ONCE_OPENED':
      return typeof frame.groupId === 'string' && typeof frame.messageId === 'string'
        ? {
            type: 'VIEW_ONCE_OPENED',
            groupId: frame.groupId,
            messageId: frame.messageId,
            userId: typeof frame.userId === 'string' ? frame.userId : undefined,
            lastReadAt: typeof frame.lastReadAt === 'string' ? frame.lastReadAt : undefined,
          }
        : null;
    case 'E2EE_COMMIT':
    case 'E2EE_WELCOME':
      return typeof frame.groupId === 'string'
        ? {
            type: frame.type,
            groupId: frame.groupId,
            userId: typeof frame.userId === 'string' ? frame.userId : undefined,
            e2eeEpoch: typeof frame.e2eeEpoch === 'number' ? frame.e2eeEpoch : undefined,
            e2eeSeq: typeof frame.e2eeSeq === 'number' ? frame.e2eeSeq : undefined,
            targetDeviceId: typeof frame.targetDeviceId === 'string' ? frame.targetDeviceId : undefined,
          }
        : null;
    case 'SUBSCRIBED':
    case 'UNSUBSCRIBED':
      return typeof frame.groupId === 'string' ? { type: frame.type, groupId: frame.groupId } : null;
    case 'PONG':
      return { type: 'PONG' };
    case 'ERROR':
      return {
        type: 'ERROR',
        groupId: typeof frame.groupId === 'string' ? frame.groupId : undefined,
        message: typeof frame.message === 'string' ? frame.message : 'Chat error',
      };
    default:
      return null;
  }
}

/**
 * {@code wss://} address of {@code /ws/chat} through APISIX, with the access token as
 * {@code ?token=} (browsers cannot set headers on a WebSocket). A relative API base
 * ({@code /api/v1}, the LAN dev proxy) gets the page's host.
 */
export function buildChatSocketUrl(
  apiBaseUrl: string,
  accessToken: string,
  pageHost: string | undefined = (globalThis as { location?: { host?: string } }).location?.host,
): string {
  let base = `${apiBaseUrl.trim().replace(/\/+$/, '').replace(/\/api\/v1$/i, '')}/ws/chat`;
  if (base.startsWith('/') && !base.startsWith('//') && pageHost) {
    base = `wss://${pageHost}${base}`;
  }
  return `${base.replace(/^(?:https?|wss?):\/\//i, 'wss://')}?token=${encodeURIComponent(accessToken)}`;
}

/** Reconnect delay: 1 s, 2 s, 4 s ... at most 30 s. */
export function chatReconnectDelayMs(attempt: number): number {
  return Math.min(30_000, 1_000 * 2 ** Math.max(0, Math.min(attempt, 5)));
}

/** Badge text for the Chat tab: nothing at 0, "99+" past 99. */
export function formatUnreadBadge(count: number): string | undefined {
  if (!Number.isFinite(count) || count <= 0) return undefined;
  return count > 99 ? '99+' : String(Math.floor(count));
}

/** Human-readable file size, e.g. "245 KB" or "2.4 MB". */
export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** "Missed Video Call", as the user sees it; {@code own} when they were the caller. */
export function callTitle({ video, outcome }: CallInfoDto, own: boolean): string {
  const noun = video ? 'video call' : 'call';
  if (outcome === 'ANSWERED') return `${own ? 'Outgoing' : 'Incoming'} ${noun}`;
  if (outcome === 'DECLINED') return `Declined ${noun}`;
  if (own) return `${outcome === 'CANCELLED' ? 'Cancelled' : 'Outgoing'} ${noun}`;
  return `Missed ${noun}`;
}

/** "45 sec", "4 min", "1 h 5 min". */
export function callDuration(seconds: number): string {
  if (seconds < 60) return `${Math.max(1, Math.round(seconds))} sec`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  return minutes % 60 ? `${Math.floor(minutes / 60)} h ${minutes % 60} min` : `${minutes / 60} h`;
}

/** Short label for a message when shown as a preview or reply quote. */
export function messagePreviewText(
  message: Pick<ChatMessageDto, 'type' | 'body' | 'deleted' | 'attachment' | 'e2eeVersion'>,
): string {
  if (message.deleted) return 'Message deleted';
  if (message.attachment?.viewOnce) {
    return message.type === 'PHOTO' || message.attachment.kind === 'IMAGE' ? 'One-time photo' : 'One-time video';
  }
  if (message.body?.trim()) return message.body;
  if (message.e2eeVersion != null && !message.attachment) return 'Encrypted message';
  if (message.type === 'PHOTO' || message.attachment?.kind === 'IMAGE') return 'Photo';
  if (message.type === 'VOICE') return 'Voice message';
  if (message.type === 'FILE' || message.attachment?.kind === 'FILE') {
    return message.attachment?.fileName ? `File: ${message.attachment.fileName}` : 'File';
  }
  return '';
}

/** Marks a one-time media message as opened by the signed-in user. */
export function applyViewOnceOpened(messages: readonly ChatMessageDto[], messageId: string): ChatMessageDto[] {
  return messages.map((message) => {
    if (message.messageId !== messageId || !message.attachment?.viewOnce || message.attachment.viewedByMe) {
      return message;
    }
    return { ...message, attachment: { ...message.attachment, viewedByMe: true } };
  });
}

/** Only the sender may edit their own active TEXT message. */
export function canEditMessage(message: ChatMessageDto, currentUserId: string | null | undefined): boolean {
  return Boolean(currentUserId) && message.type === 'TEXT' && !message.deleted && message.senderId === currentUserId;
}

/** Active plaintext TEXT messages can be forwarded directly. */
export function canForwardMessage(message: ChatMessageDto): boolean {
  return message.type === 'TEXT' && !message.deleted && Boolean(message.body) && message.e2eeVersion == null;
}

/** Owners/admins can pin or unpin active non-SYSTEM messages (excluding one-time media). */
export function canPinMessage(message: ChatMessageDto, canPin: boolean): boolean {
  return canPin && !message.deleted && message.type !== 'SYSTEM' && !message.attachment?.viewOnce;
}

/** Whether a message is pinned now: a pin with an end is over at that moment, also before the server says so. */
export function isPinned(message: Pick<ChatMessageDto, 'pinnedAt' | 'pinnedUntil' | 'deleted'>, now: number = Date.now()): boolean {
  if (message.deleted || !message.pinnedAt) return false;
  return !message.pinnedUntil || Date.parse(message.pinnedUntil) > now;
}

/** "Unpins in 6 days", or that it stays. */
export function pinExpiryText(pinnedUntil: string | null | undefined, now: number = Date.now()): string {
  if (!pinnedUntil) return 'Stays until someone unpins it';
  const minutes = Math.max(1, Math.round((Date.parse(pinnedUntil) - now) / 60_000));
  const [count, unit] =
    minutes < 60 ? [minutes, 'minute'] : minutes < 48 * 60 ? [Math.round(minutes / 60), 'hour'] : [Math.round(minutes / 1440), 'day'];
  return `Unpins in ${count} ${unit}${count === 1 ? '' : 's'}`;
}

/**
 * A live message carries the poll as the member who caused the event sees it, so the viewer's own
 * ticks are kept.
 */
export function keepOwnVotes(messages: readonly ChatMessageDto[], incoming: ChatMessageDto): ChatMessageDto {
  if (!incoming.poll) return incoming;
  const shown = messages.find(({ messageId }) => messageId === incoming.messageId)?.poll;
  const mine = new Set(shown?.options.filter(({ votedByMe }) => votedByMe).map(({ id }) => id));
  return {
    ...incoming,
    poll: { ...incoming.poll, options: incoming.poll.options.map((option) => ({ ...option, votedByMe: mine.has(option.id) })) },
  };
}

/** Newest currently pinned active message, or null when none is pinned. */
export function latestPinnedMessage(
  messages: readonly ChatMessageDto[],
  now: number = Date.now(),
): ChatMessageDto | null {
  let latest: ChatMessageDto | null = null;
  let latestTs = -Infinity;
  for (const message of messages) {
    if (!isPinned(message, now)) continue;
    const ts = Date.parse(message.pinnedAt!);
    const score = Number.isFinite(ts) ? ts : 0;
    if (!latest || score > latestTs || (score === latestTs && message.messageId > latest.messageId)) {
      latest = message;
      latestTs = score;
    }
  }
  return latest;
}

/** The sender may delete their own message; the group owner may also delete any non-SYSTEM message. */
export function canDeleteMessage(
  message: ChatMessageDto,
  currentUserId: string | null | undefined,
  canModerate = false,
): boolean {
  if (!currentUserId || message.type === 'SYSTEM' || message.deleted) return false;
  return message.senderId === currentUserId || canModerate;
}

/**
 * "You", the name in {@code namesById} (every current member is in it), or "Former member" for
 * someone who has left the group since.
 */
export function senderLabel(
  message: Pick<ChatMessageDto, 'senderId'>,
  namesById: ReadonlyMap<string, string>,
  currentUserId: string | null | undefined,
): string {
  if (!message.senderId) return BRAND_NAME;
  if (message.senderId === currentUserId) return 'You';
  return namesById.get(message.senderId) ?? 'Former member';
}

/** "14:05" for today, "23 Dec, 14:05" for earlier days, in the viewer's time zone. */
export function formatMessageTime(iso: string, now: Date = new Date()): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const time = formatClock(date);
  const sameDay =
    date.getFullYear() === now.getFullYear() && date.getMonth() === now.getMonth() && date.getDate() === now.getDate();
  if (sameDay) return time;
  const month = date.toLocaleString('en-GB', { month: 'short' });
  return `${date.getDate()} ${month}, ${time}`;
}

/** How far each other member has read, by user ID; null for one who has not read the chat yet. */
export type ReadPositions = ReadonlyMap<string, string | null>;

/** Moves {@code userId}'s position forward; the same map when nothing changes. */
export function advanceRead(positions: ReadPositions, userId: string, readAt: string): ReadPositions {
  // Not one of the others (yourself, or someone who has left): ticks do not wait for them.
  if (!positions.has(userId)) return positions;
  const previous = positions.get(userId);
  if (previous && Date.parse(previous) >= Date.parse(readAt)) return positions;
  return new Map(positions).set(userId, readAt);
}

/** Whether every other current member has read past the message; false when there is nobody else. */
export function isReadByAll(message: ChatMessageDto, positions: ReadPositions): boolean {
  if (positions.size === 0) return false;
  const sentAt = Date.parse(message.createdAt);
  for (const readAt of positions.values()) {
    if (!readAt || Date.parse(readAt) < sentAt) return false;
  }
  return true;
}

export interface TypingParticipant {
  name: string;
  activity?: ChatTypingActivity;
}

export type TypingInput = string | TypingParticipant;

function normalizeTypers(items: readonly TypingInput[]): { name: string; firstName: string; activity: ChatTypingActivity }[] {
  return items.map((item) => {
    const rawName = typeof item === 'string' ? item : item.name;
    const trimmed = rawName.trim();
    const firstName = trimmed ? trimmed.split(/\s+/)[0] || 'Someone' : '';
    const activity: ChatTypingActivity = typeof item === 'string' ? 'typing' : item.activity ?? 'typing';
    return { name: trimmed || 'Someone', firstName: firstName || 'Someone', activity };
  });
}

function typingVerbPhrase(
  count: number,
  allRecording: boolean,
  isDirectOrAnonymous: boolean,
): string {
  if (allRecording) {
    return isDirectOrAnonymous ? 'recording audio…' : count === 1 ? 'is recording audio…' : 'are recording audio…';
  }
  return isDirectOrAnonymous ? 'typing…' : count === 1 ? 'is typing…' : 'are typing…';
}

/** "Ravi is typing…" (or "Ravi is recording audio…") for the group/direct header; null when nobody is active. */
export function typingLabel(names: readonly TypingInput[]): string | null {
  const typers = normalizeTypers(names);
  if (typers.length === 0) return null;
  const allRecording = typers.every((item) => item.activity === 'recording');
  const verb = typingVerbPhrase(typers.length, allRecording, false);
  if (typers.length === 1) return `${typers[0]!.firstName} ${verb}`;
  if (typers.length === 2) return `${typers[0]!.firstName} and ${typers[1]!.firstName} ${verb}`;
  return `${typers.length} people ${verb}`;
}

/** Compact live typing/recording text for sidebar conversation rows. */
export function sidebarTypingLabel(
  kind: 'group' | 'direct',
  typersInput: readonly TypingInput[],
): string | null {
  if (typersInput.length === 0) return null;
  const typers = normalizeTypers(typersInput);
  const allRecording = typers.every((item) => item.activity === 'recording');
  if (kind === 'direct') {
    return typingVerbPhrase(1, allRecording, true);
  }
  const hasRealNames = typersInput.some((item) => {
    const raw = typeof item === 'string' ? item : item.name;
    return raw.trim().length > 0 && raw.trim() !== 'Someone';
  });
  if (!hasRealNames && typers.length === 1) {
    return typingVerbPhrase(1, allRecording, true);
  }
  return typingLabel(typers);
}

/** The names above the typing dots; the dots say the rest. */
export function typingNames(names: readonly TypingInput[]): string {
  const typers = normalizeTypers(names);
  if (typers.length === 1) return typers[0]!.name;
  if (typers.length === 2) return `${typers[0]!.firstName} and ${typers[1]!.firstName}`;
  return `${typers.length} people`;
}

/**
 * What a reply shows of the message it answers: as that message is now when it is loaded (it may
 * have been deleted since), else as it was when the reply was loaded.
 */
export function quoteFor(reply: ChatMessageDto, messages: readonly ChatMessageDto[]): QuotedMessageDto | null {
  if (!reply.replyTo || reply.deleted) return null;
  const { messageId } = reply.replyTo;
  const original = messages.find((message) => message.messageId === messageId);
  if (!original || original.deleted) return original ?? reply.replyTo;
  return { ...original, body: messagePreviewText(original) };
}

/** The emoji Chat Service accepts as reactions. */
export const REACTION_EMOJI = ['👍', '❤️', '😂', '😮', '😢', '🙏', '🔥', '🎉'] as const;

/** Puts {@code userId}'s emoji on a message, in place of the one they had; null takes it off. */
export function applyReaction(
  messages: readonly ChatMessageDto[],
  { messageId, userId, emoji }: { messageId: string; userId: string; emoji?: string | null },
): ChatMessageDto[] {
  return messages.map((message) => {
    if (message.messageId !== messageId || message.deleted) return message;
    const before = message.reactions ?? [];
    // Already so (the live echo of your own tap): keep the order.
    if (emoji && before.some((reaction) => reaction.emoji === emoji && reaction.userIds.includes(userId))) return message;
    const reactions = before
      .map((reaction) => ({ ...reaction, userIds: reaction.userIds.filter((id) => id !== userId) }))
      .filter((reaction) => reaction.userIds.length > 0 || reaction.emoji === emoji);
    if (emoji) {
      const same = reactions.find((reaction) => reaction.emoji === emoji);
      if (same) same.userIds.push(userId);
      else reactions.push({ emoji, userIds: [userId] });
    }
    return { ...message, reactions };
  });
}

/** The emoji this user has on the message. */
export function ownReaction(message: ChatMessageDto, userId: string | null | undefined): string | null {
  if (!userId) return null;
  return message.reactions?.find((reaction) => reaction.userIds.includes(userId))?.emoji ?? null;
}

/** Percentage (0–100) for a poll option bar. */
export function pollOptionPercent(voteCount: number, totalVotes: number): number {
  if (!Number.isFinite(totalVotes) || totalVotes <= 0 || !Number.isFinite(voteCount) || voteCount <= 0) {
    return 0;
  }
  return Math.round((voteCount / totalVotes) * 100);
}

/** Merges a {@code POLL_UPDATED} event or HTTP poll response into the loaded message list. */
export function applyPollUpdate(
  messages: readonly ChatMessageDto[],
  event: Pick<ChatPollUpdatedFrame, 'messageId' | 'poll' | 'userId' | 'selectedOptionIds'> | { messageId: string; poll: PollDto },
  currentUserId: string | null | undefined,
): ChatMessageDto[] {
  return messages.map((message) => {
    if (message.messageId !== event.messageId || message.deleted) return message;
    const previousById = new Map((message.poll?.options ?? []).map((opt) => [opt.id, opt.votedByMe]));
    const frameUserId = 'userId' in event ? event.userId : undefined;
    const isFromWs = frameUserId !== undefined;
    const isOwnWs = Boolean(frameUserId && currentUserId && frameUserId === currentUserId);
    const selectedSet =
      isOwnWs && 'selectedOptionIds' in event && event.selectedOptionIds
        ? new Set(event.selectedOptionIds)
        : null;

    const options = event.poll.options.map((option) => ({
      ...option,
      votedByMe: selectedSet
        ? selectedSet.has(option.id)
        : isFromWs
          ? (previousById.get(option.id) ?? false)
          : option.votedByMe,
    }));
    return {
      ...message,
      poll: { ...event.poll, options },
    };
  });
}

/** Applies an optimistic vote toggle locally before the server confirms. */
export function applyOptimisticPollVote(
  messages: readonly ChatMessageDto[],
  messageId: string,
  optionId: string,
): ChatMessageDto[] {
  return messages.map((message) => {
    if (message.messageId !== messageId || message.deleted || !message.poll) return message;
    const poll = message.poll;
    if (poll.closed) return message;

    const target = poll.options.find((opt) => opt.id === optionId);
    if (!target) return message;

    const options = poll.options.map((opt) => {
      if (!poll.allowMultiple) {
        if (opt.id === optionId) {
          const nextVoted = !opt.votedByMe;
          return {
            ...opt,
            votedByMe: nextVoted,
            voteCount: Math.max(0, opt.voteCount + (nextVoted ? 1 : -1)),
          };
        }
        if (opt.votedByMe) {
          return {
            ...opt,
            votedByMe: false,
            voteCount: Math.max(0, opt.voteCount - 1),
          };
        }
        return opt;
      }

      if (opt.id === optionId) {
        const nextVoted = !opt.votedByMe;
        return {
          ...opt,
          votedByMe: nextVoted,
          voteCount: Math.max(0, opt.voteCount + (nextVoted ? 1 : -1)),
        };
      }
      return opt;
    });

    const totalVotes = options.reduce((sum, opt) => sum + opt.voteCount, 0);
    return {
      ...message,
      poll: { ...poll, options, totalVotes },
    };
  });
}

/** The newest message loaded: what marking the chat read points at. */
export function newestMessageId(messages: readonly ChatMessageDto[]): string | null {
  return messages.length ? messages[messages.length - 1]!.messageId : null;
}
