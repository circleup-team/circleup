import type { ApiErrorPayload } from '../../shared/auth/index.ts';
import {
  ChatApiError,
  type ChatAccessDto,
  type ChatAttachmentDto,
  type ChatAttachmentKind,
  type ChatHistoryDto,
  type ChatMessageDto,
  type ChatReadsDto,
  type ChatSearchDto,
  type ChatUnreadDto,
  type CreatePollRequest,
  type DirectChatDto,
  type EffectiveChatRulesDto,
  type GroupPresenceDto,
  type PollDto,
  type PinDuration,
  type SharedKind,
  type SlowModeQueueDto,
} from './types.ts';

export type AuthorizedFetch = (pathOrUrl: string, init?: RequestInit) => Promise<Response>;

/** Chat Service is under {@code /api/v1} on APISIX ({@code infra/apisix/routes/chat.yaml}). */
export function resolveChatApiRoot(apiBaseUrl: string): string {
  const origin = apiBaseUrl.trim().replace(/\/+$/, '').replace(/\/api\/v1$/i, '');
  return `${origin}/api/v1`;
}

async function parseJsonOrThrow<T>(response: Response, fallbackMessage: string): Promise<T> {
  if (response.ok) {
    return (await response.json()) as T;
  }
  let payload: ApiErrorPayload | null = null;
  try {
    payload = (await response.json()) as ApiErrorPayload;
  } catch {
    payload = null;
  }
  throw new ChatApiError({
    status: payload?.status ?? response.status,
    error: payload?.error ?? (response.statusText || 'ERROR'),
    message: payload?.message || fallbackMessage,
  });
}

export interface ChatClient {
  /** Newest page when {@code before} is absent; limit 1 to 100 (Chat Service default 50). */
  listMessages(groupId: string, options?: { before?: string | null; limit?: number }): Promise<ChatHistoryDto>;
  /** A retry with the same {@code clientMessageId} returns the stored message instead of a second one. */
  sendMessage(
    groupId: string,
    body: string,
    clientMessageId?: string,
    replyToId?: string,
    attachment?: Pick<ChatAttachmentDto, 'attachmentId' | 'kind' | 'fileName' | 'contentType' | 'sizeBytes' | 'durationMs' | 'viewOnce'>,
    e2ee?: { e2eeVersion: 1; e2eeEpoch: number; e2eeCiphertext: string; e2eeSenderDeviceId: string },
  ): Promise<ChatMessageDto>;
  /** Uploads a photo, file or recording for a chat to Media Service. */
  uploadAttachment(
    groupId: string,
    file: File | Blob,
    kind: ChatAttachmentKind,
    viewOnce?: boolean,
    encrypted?: boolean,
  ): Promise<ChatAttachmentDto>;
  /** Marks a one-time photo or video message as opened by the signed-in recipient. */
  openViewOnce(
    groupId: string,
    messageId: string,
  ): Promise<{ messageId: string; attachmentId: string; opened: boolean; openedAt: string }>;
  /** Adds the picture shown for a video before it is played. */
  uploadVideoPreview(attachmentId: string, picture: Blob): Promise<void>;
  /** Sends your edit for one of your own text messages. */
  editMessage(
    groupId: string,
    messageId: string,
    body: string | null,
    e2ee?: { e2eeVersion: 1; e2eeEpoch: number; e2eeCiphertext: string; e2eeSenderDeviceId: string },
  ): Promise<ChatMessageDto>;
  /** Pins a message in a group (owner/admin only); pinning again starts the time anew. */
  pinMessage(groupId: string, messageId: string, duration: PinDuration): Promise<ChatMessageDto>;
  /** Unpins a message in a group (owner/admin only). */
  unpinMessage(groupId: string, messageId: string): Promise<ChatMessageDto>;
  /** Currently pinned messages of a group, newest pinned first. */
  listPinned(groupId: string): Promise<ChatMessageDto[]>;
  /** Forwards a message to another group where the user is a member. */
  forwardMessage(groupId: string, messageId: string, targetGroupId: string): Promise<ChatMessageDto>;
  /** Only your own message; returns it without its text. */
  deleteMessage(groupId: string, messageId: string): Promise<ChatMessageDto>;
  getUnread(groupId: string): Promise<ChatUnreadDto>;
  markRead(groupId: string, messageId: string): Promise<ChatUnreadDto>;
  /** Messages of the whole history that contain {@code query}. */
  searchMessages(groupId: string, query: string, before?: string | null): Promise<ChatSearchDto>;
  /** Photos, files or messages with links of the whole history, newest first. */
  listShared(groupId: string, kind: SharedKind, before?: string | null): Promise<ChatSearchDto>;
  /** Sets your emoji on a message, in place of the one you had; null takes it off. */
  react(groupId: string, messageId: string, emoji: string | null): Promise<void>;
  /** How far the other members have read, for the read ticks. */
  getReads(groupId: string): Promise<ChatReadsDto>;
  /** Who is online in a group, and when the others were last seen. */
  getPresence(groupId: string): Promise<GroupPresenceDto>;
  /** Creates a live poll message in the group chat. */
  createPoll(groupId: string, request: CreatePollRequest): Promise<ChatMessageDto>;
  /** Records or toggles a vote on a poll option. */
  votePoll(groupId: string, messageId: string, optionId: string): Promise<PollDto>;
  /** Clears the caller's vote(s) on a poll. */
  removePollVote(groupId: string, messageId: string): Promise<PollDto>;
  /** Opens or returns the existing 1:1 direct conversation with {@code targetUserId}. */
  openDirectChat(targetUserId: string): Promise<DirectChatDto>;
  /** Lists all 1:1 direct conversations of the signed-in user. */
  listDirectChats(): Promise<DirectChatDto[]>;
  /** Loads metadata and send permission for one 1:1 direct conversation. */
  getDirectChat(conversationId: string): Promise<DirectChatDto>;
  /** Turns the user's own notifications of a direct chat off or on. */
  setDirectChatMuted(conversationId: string, muted: boolean): Promise<DirectChatDto>;
  getEffectiveRules(): Promise<EffectiveChatRulesDto>;
  getChatAccess(groupId: string): Promise<ChatAccessDto>;
  listQueuedMessages(groupId: string): Promise<SlowModeQueueDto[]>;
  enqueueMessage(
    groupId: string,
    body?: string | null,
    replyToId?: string,
    attachment?: Pick<ChatAttachmentDto, 'attachmentId' | 'kind' | 'fileName' | 'contentType' | 'sizeBytes' | 'durationMs' | 'viewOnce'>,
    e2ee?: { e2eeVersion: 1; e2eeEpoch: number; e2eeCiphertext: string; e2eeSenderDeviceId: string },
  ): Promise<SlowModeQueueDto>;
  cancelQueuedMessage(groupId: string, queueId: string): Promise<SlowModeQueueDto[]>;
}

export function createChatClient(authorizedFetch: AuthorizedFetch, apiBaseUrl: string): ChatClient {
  const root = resolveChatApiRoot(apiBaseUrl);
  const messagesUrl = (groupId: string, suffix = '') =>
    `${root}/groups/${encodeURIComponent(groupId)}/messages${suffix}`;
  const pollsUrl = (groupId: string, suffix = '') =>
    `${root}/groups/${encodeURIComponent(groupId)}/polls${suffix}`;

  return {
    async listMessages(groupId, options = {}) {
      const query = new URLSearchParams();
      if (options.before) query.set('before', options.before);
      if (options.limit !== undefined) query.set('limit', String(options.limit));
      const text = query.toString();
      const suffix = text ? `?${text}` : '';
      return parseJsonOrThrow<ChatHistoryDto>(
        await authorizedFetch(messagesUrl(groupId, suffix)),
        'Unable to load messages.',
      );
    },

    async sendMessage(groupId, body, clientMessageId, replyToId, attachment, e2ee) {
      const response = await authorizedFetch(messagesUrl(groupId), {
        method: 'POST',
        body: JSON.stringify({
          body: e2ee ? null : (body || null),
          ...(clientMessageId && { clientMessageId }),
          ...(replyToId && { replyToId }),
          ...(attachment && { attachment }),
          ...(e2ee ?? {}),
        }),
      });
      return parseJsonOrThrow<ChatMessageDto>(response, 'Unable to send the message.');
    },

    async uploadAttachment(groupId, file, kind, viewOnce, encrypted) {
      const query = new URLSearchParams({ kind });
      if (viewOnce) query.set('viewOnce', 'true');
      if (encrypted) query.set('encrypted', 'true');
      const url = `${root}/groups/${encodeURIComponent(groupId)}/chat-attachments?${query.toString()}`;
      const name = encrypted ? 'encrypted.bin' : (file instanceof File && file.name ? file.name : (kind === 'IMAGE' ? 'photo.jpg' : 'file'));
      const response = await authorizedFetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': encrypted ? 'application/octet-stream' : (file.type || 'application/octet-stream'),
          'X-File-Name': encodeURIComponent(name),
        },
        body: file,
      });
      return parseJsonOrThrow<ChatAttachmentDto>(response, 'Unable to upload the attachment.');
    },

    async openViewOnce(groupId, messageId) {
      const response = await authorizedFetch(messagesUrl(groupId, `/${encodeURIComponent(messageId)}/view-once/open`), {
        method: 'POST',
      });
      return parseJsonOrThrow<{ messageId: string; attachmentId: string; opened: boolean; openedAt: string }>(
        response,
        'Unable to record view-once open.',
      );
    },

    async uploadVideoPreview(attachmentId, picture) {
      const response = await authorizedFetch(`${root}/chat-attachments/${encodeURIComponent(attachmentId)}/thumbnail`, {
        method: 'PUT',
        headers: { 'Content-Type': 'image/jpeg' },
        body: picture,
      });
      if (!response.ok) throw new Error('Unable to upload the preview picture.');
    },

    async editMessage(groupId, messageId, body, e2ee) {
      const response = await authorizedFetch(messagesUrl(groupId, `/${encodeURIComponent(messageId)}`), {
        method: 'PATCH',
        body: JSON.stringify(e2ee ? { body: null, ...e2ee } : { body }),
      });
      return parseJsonOrThrow<ChatMessageDto>(response, 'Unable to edit the message.');
    },

    async pinMessage(groupId, messageId, duration) {
      const response = await authorizedFetch(messagesUrl(groupId, `/${encodeURIComponent(messageId)}/pin`), {
        method: 'POST',
        body: JSON.stringify({ duration }),
      });
      return parseJsonOrThrow<ChatMessageDto>(response, 'Unable to pin the message.');
    },

    async unpinMessage(groupId, messageId) {
      const response = await authorizedFetch(messagesUrl(groupId, `/${encodeURIComponent(messageId)}/pin`), {
        method: 'DELETE',
      });
      return parseJsonOrThrow<ChatMessageDto>(response, 'Unable to unpin the message.');
    },

    async listPinned(groupId) {
      return parseJsonOrThrow<ChatMessageDto[]>(
        await authorizedFetch(`${root}/groups/${encodeURIComponent(groupId)}/pinned`),
        'Unable to load pinned messages.',
      );
    },

    async forwardMessage(groupId, messageId, targetGroupId) {
      const response = await authorizedFetch(messagesUrl(groupId, `/${encodeURIComponent(messageId)}/forward`), {
        method: 'POST',
        body: JSON.stringify({ targetGroupId }),
      });
      return parseJsonOrThrow<ChatMessageDto>(response, 'Unable to forward the message.');
    },

    async deleteMessage(groupId, messageId) {
      const response = await authorizedFetch(messagesUrl(groupId, `/${encodeURIComponent(messageId)}`), {
        method: 'DELETE',
      });
      return parseJsonOrThrow<ChatMessageDto>(response, 'Unable to delete the message.');
    },

    async getUnread(groupId) {
      return parseJsonOrThrow<ChatUnreadDto>(
        await authorizedFetch(messagesUrl(groupId, '/unread')),
        'Unable to load the unread count.',
      );
    },

    async markRead(groupId, messageId) {
      const response = await authorizedFetch(messagesUrl(groupId, '/read'), {
        method: 'PUT',
        body: JSON.stringify({ messageId }),
      });
      return parseJsonOrThrow<ChatUnreadDto>(response, 'Unable to mark the chat as read.');
    },

    async searchMessages(groupId, query, before) {
      const params = new URLSearchParams({ q: query, limit: '30' });
      if (before) params.set('before', before);
      return parseJsonOrThrow<ChatSearchDto>(
        await authorizedFetch(messagesUrl(groupId, `/search?${params.toString()}`)),
        'Unable to search the chat.',
      );
    },

    async listShared(groupId, kind, before) {
      const params = new URLSearchParams({ kind, limit: '30' });
      if (before) params.set('before', before);
      return parseJsonOrThrow<ChatSearchDto>(
        await authorizedFetch(messagesUrl(groupId, `/shared?${params.toString()}`)),
        'Unable to load what was shared here.',
      );
    },

    async react(groupId, messageId, emoji) {
      const response = await authorizedFetch(
        messagesUrl(groupId, `/${encodeURIComponent(messageId)}/reaction`),
        emoji ? { method: 'PUT', body: JSON.stringify({ emoji }) } : { method: 'DELETE' },
      );
      if (!response.ok) await parseJsonOrThrow(response, 'Unable to react to the message.');
    },

    async getReads(groupId) {
      return parseJsonOrThrow<ChatReadsDto>(
        await authorizedFetch(messagesUrl(groupId, '/reads')),
        'Unable to load who has read the chat.',
      );
    },

    async getPresence(groupId) {
      return parseJsonOrThrow<GroupPresenceDto>(
        await authorizedFetch(`${root}/groups/${encodeURIComponent(groupId)}/presence`),
        'Unable to load who is online.',
      );
    },

    async createPoll(groupId, request) {
      const response = await authorizedFetch(pollsUrl(groupId), {
        method: 'POST',
        body: JSON.stringify(request),
      });
      return parseJsonOrThrow<ChatMessageDto>(response, 'Unable to create poll.');
    },

    async votePoll(groupId, messageId, optionId) {
      const response = await authorizedFetch(pollsUrl(groupId, `/${encodeURIComponent(messageId)}/vote`), {
        method: 'POST',
        body: JSON.stringify({ optionId }),
      });
      return parseJsonOrThrow<PollDto>(response, 'Unable to submit vote.');
    },

    async removePollVote(groupId, messageId) {
      const response = await authorizedFetch(pollsUrl(groupId, `/${encodeURIComponent(messageId)}/vote`), {
        method: 'DELETE',
      });
      return parseJsonOrThrow<PollDto>(response, 'Unable to remove vote.');
    },

    async openDirectChat(targetUserId) {
      const response = await authorizedFetch(`${root}/chats/direct`, {
        method: 'POST',
        body: JSON.stringify({ targetUserId }),
      });
      return parseJsonOrThrow<DirectChatDto>(response, 'Unable to open direct chat.');
    },

    async listDirectChats() {
      const response = await authorizedFetch(`${root}/chats/direct`);
      return parseJsonOrThrow<DirectChatDto[]>(response, 'Unable to load direct chats.');
    },

    async getDirectChat(conversationId) {
      const response = await authorizedFetch(`${root}/chats/direct/${encodeURIComponent(conversationId)}`);
      return parseJsonOrThrow<DirectChatDto>(response, 'Unable to load direct chat.');
    },

    async setDirectChatMuted(conversationId, muted) {
      const response = await authorizedFetch(`${root}/chats/direct/${encodeURIComponent(conversationId)}/mute`, {
        method: 'PUT',
        body: JSON.stringify({ muted }),
      });
      return parseJsonOrThrow<DirectChatDto>(response, 'Unable to change notifications of this chat.');
    },

    async getEffectiveRules() {
      return parseJsonOrThrow<EffectiveChatRulesDto>(
        await authorizedFetch(`${root}/chat/rules/effective`),
        'Unable to load chat rules.',
      );
    },

    async getChatAccess(groupId) {
      return parseJsonOrThrow<ChatAccessDto>(
        await authorizedFetch(`${root}/groups/${encodeURIComponent(groupId)}/access`),
        'Unable to load chat access.',
      );
    },

    async listQueuedMessages(groupId) {
      return parseJsonOrThrow<SlowModeQueueDto[]>(
        await authorizedFetch(`${root}/groups/${encodeURIComponent(groupId)}/queued-messages`),
        'Unable to load queued messages.',
      );
    },

    async enqueueMessage(groupId, body, replyToId, attachment, e2ee) {
      const response = await authorizedFetch(
        `${root}/groups/${encodeURIComponent(groupId)}/queued-messages`,
        {
          method: 'POST',
          body: JSON.stringify({
            body: e2ee ? null : (body || null),
            ...(replyToId && { replyToId }),
            ...(attachment && { attachment }),
            ...(e2ee ?? {}),
          }),
        },
      );
      return parseJsonOrThrow<SlowModeQueueDto>(response, 'Unable to queue the message.');
    },

    async cancelQueuedMessage(groupId, queueId) {
      const response = await authorizedFetch(
        `${root}/groups/${encodeURIComponent(groupId)}/queued-messages/${encodeURIComponent(queueId)}`,
        { method: 'DELETE' },
      );
      return parseJsonOrThrow<SlowModeQueueDto[]>(response, 'Unable to cancel the queued message.');
    },
  };
}
