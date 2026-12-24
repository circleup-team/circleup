import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type Ref, type UIEvent } from 'react';
import { Alert, Badge, Button, EmptyState, Modal } from '../../components/ui/index.ts';
import { isAccessTokenExpiring, useAuth } from '../../shared/auth/index.ts';
import { createChatClient } from './chatClient.ts';
import {
  buildChatSocketUrl,
  canDeleteMessage,
  characterCount,
  checkDraft,
  DEFAULT_CHAT_RULES,
  formatMessageTime,
  mergeMessages,
  newestMessageId,
  senderLabel,
} from './chatLogic.ts';
import { ChatSocket } from './chatSocket.ts';
import { ChatApiError, type ChatMessageDto, type ChatSocketStatus, type EffectiveChatRulesDto } from './types.ts';
import './chat.css';

/** A group member as the chat needs it: who wrote a message. */
export interface ChatMember {
  userId: string;
  displayName?: string | null;
}

export interface ChatViewProps {
  messages: readonly ChatMessageDto[];
  namesById: ReadonlyMap<string, string>;
  currentUserId: string | null | undefined;
  rules: EffectiveChatRulesDto;
  status: ChatSocketStatus;
  loading?: boolean;
  loadError?: string | null;
  hasMore?: boolean;
  loadingOlder?: boolean;
  draft: string;
  sending?: boolean;
  sendError?: string | null;
  deletingId?: string | null;
  now?: Date;
  onLoadOlder?: () => void;
  onDraftChange: (draft: string) => void;
  onSend: () => void;
  onDelete?: (message: ChatMessageDto) => void;
  onDismissSendError?: () => void;
  onRetryLoad?: () => void;
  /** The scrolling message list, for keeping it at the newest message. */
  logRef?: Ref<HTMLDivElement>;
  onLogScroll?: (event: UIEvent<HTMLDivElement>) => void;
}

const STATUS_TEXT: Record<ChatSocketStatus, string> = {
  connecting: 'Connecting',
  live: 'Live',
  reconnecting: 'Reconnecting',
  offline: 'Offline',
};

/** The chat of one group: history, live status and the composer. Holds no state of its own. */
export function ChatView({
  messages,
  namesById,
  currentUserId,
  rules,
  status,
  loading = false,
  loadError = null,
  hasMore = false,
  loadingOlder = false,
  draft,
  sending = false,
  sendError = null,
  deletingId = null,
  now,
  onLoadOlder,
  onDraftChange,
  onSend,
  onDelete,
  onDismissSendError,
  onRetryLoad,
  logRef,
  onLogScroll,
}: ChatViewProps) {
  const check = checkDraft(draft, rules.maxMessageLength);
  const length = characterCount(draft.trim());
  const nearLimit = length > rules.maxMessageLength * 0.9;

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    // Enter sends, Shift+Enter starts a new line; not while an IME is composing.
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      if (check.ok && !sending) onSend();
    }
  }

  return (
    <section className="cu-chat" aria-label="Group chat">
      <div className="cu-chat-head">
        <span className={`cu-chat-status cu-chat-status-${status}`} role="status">
          <span className="cu-chat-status-dot" aria-hidden="true" />
          {STATUS_TEXT[status]}
        </span>
        {!rules.chatEnabled && <Badge tone="warning">Read only</Badge>}
      </div>

      <div className="cu-chat-log" role="log" aria-live="polite" aria-busy={loading} ref={logRef} onScroll={onLogScroll}>
        {hasMore && (
          <div className="cu-chat-older">
            <Button variant="ghost" size="sm" loading={loadingOlder} onClick={onLoadOlder}>
              Load older messages
            </Button>
          </div>
        )}

        {loadError && (
          <Alert
            tone="danger"
            title="Messages could not be loaded"
            actions={onRetryLoad ? <Button size="sm" variant="secondary" onClick={onRetryLoad}>Try again</Button> : undefined}
          >
            {loadError}
          </Alert>
        )}

        {loading && messages.length === 0 && <p className="cu-chat-hint">Loading messages…</p>}

        {!loading && !loadError && messages.length === 0 && (
          <EmptyState title="No messages yet" description="Say hello to the group." />
        )}

        <ol className="cu-chat-list">
          {messages.map((message) => {
            if (message.type === 'SYSTEM') {
              return (
                <li key={message.messageId} className="cu-chat-system">
                  <span>{message.deleted ? 'Message deleted' : message.body}</span>
                  <time dateTime={message.createdAt}>{formatMessageTime(message.createdAt, now)}</time>
                </li>
              );
            }
            const own = Boolean(currentUserId) && message.senderId === currentUserId;
            return (
              <li
                key={message.messageId}
                className={['cu-chat-msg', own ? 'cu-chat-msg-own' : '', message.deleted ? 'cu-chat-msg-deleted' : '']
                  .filter(Boolean)
                  .join(' ')}
              >
                <div className="cu-chat-msg-meta">
                  <span className="cu-chat-msg-sender">{senderLabel(message, namesById, currentUserId)}</span>
                  <time dateTime={message.createdAt}>{formatMessageTime(message.createdAt, now)}</time>
                </div>
                <p className="cu-chat-msg-body">{message.deleted ? 'Message deleted' : message.body}</p>
                {onDelete && canDeleteMessage(message, currentUserId) && (
                  <button
                    type="button"
                    className="cu-chat-msg-delete"
                    aria-label="Delete message"
                    disabled={deletingId === message.messageId}
                    onClick={() => onDelete(message)}
                  >
                    Delete
                  </button>
                )}
              </li>
            );
          })}
        </ol>
      </div>

      {sendError && (
        <Alert tone="danger" title="Not sent" onDismiss={onDismissSendError}>
          {sendError}
        </Alert>
      )}

      {rules.chatEnabled ? (
        <form
          className="cu-chat-composer"
          onSubmit={(event) => {
            event.preventDefault();
            if (check.ok && !sending) onSend();
          }}
        >
          <label className="cu-sr-only" htmlFor="cu-chat-draft">
            Message
          </label>
          <textarea
            id="cu-chat-draft"
            className="cu-chat-input"
            rows={2}
            placeholder="Write a message"
            value={draft}
            aria-invalid={!check.ok && check.error !== null}
            aria-describedby="cu-chat-count"
            onChange={(event) => onDraftChange(event.target.value)}
            onKeyDown={handleKeyDown}
          />
          <div className="cu-chat-composer-foot">
            <span
              id="cu-chat-count"
              className={['cu-chat-count', !check.ok && check.error ? 'cu-chat-count-over' : '']
                .filter(Boolean)
                .join(' ')}
            >
              {!check.ok && check.error
                ? check.error
                : nearLimit
                  ? `${length} / ${rules.maxMessageLength}`
                  : 'Enter to send, Shift+Enter for a new line'}
            </span>
            <Button type="submit" size="sm" loading={sending} disabled={!check.ok}>
              Send
            </Button>
          </div>
        </form>
      ) : (
        <p className="cu-chat-hint cu-chat-readonly">
          Sending messages is turned off for your region or organization. You can still read the chat.
        </p>
      )}
    </section>
  );
}

export interface GroupChatPanelProps {
  groupId: string;
  members: readonly ChatMember[];
  /** Called with 0 whenever the chat is marked read, so the tab badge can clear. */
  onUnreadChange?: (count: number) => void;
}

const PAGE_SIZE = 50;

/**
 * The Chat tab of a group (D-22): loads the newest messages, follows the chat live on
 * {@code /ws/chat}, marks what is shown as read, and sends and deletes messages.
 */
export function GroupChatPanel({ groupId, members, onUnreadChange }: GroupChatPanelProps) {
  const { authorizedFetch, apiBaseUrl, user, session, refreshSession } = useAuth();
  const client = useMemo(() => createChatClient(authorizedFetch, apiBaseUrl), [authorizedFetch, apiBaseUrl]);
  const currentUserId = user?.id ?? null;

  const [messages, setMessages] = useState<ChatMessageDto[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [nextBefore, setNextBefore] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [rules, setRules] = useState<EffectiveChatRulesDto>(DEFAULT_CHAT_RULES);
  const [status, setStatus] = useState<ChatSocketStatus>('connecting');
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<ChatMessageDto | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);

  const logRef = useRef<HTMLDivElement | null>(null);
  const stickToBottomRef = useRef(true);
  const lastMarkedRef = useRef<string | null>(null);
  const pendingSendRef = useRef<{ body: string; clientMessageId: string } | null>(null);
  const rulesRequestRef = useRef(0);
  const sessionRef = useRef(session);
  const onUnreadChangeRef = useRef(onUnreadChange);

  useEffect(() => {
    sessionRef.current = session;
    onUnreadChangeRef.current = onUnreadChange;
  }, [session, onUnreadChange]);

  const namesById = useMemo(() => {
    const names = new Map<string, string>();
    for (const member of members) {
      // A current member whose name is not known yet is still a member, not a former one.
      const name = member.displayName?.trim().replace(/\s*\(You\)$/, '');
      names.set(member.userId, name && name !== 'Unknown member' ? name : 'Group member');
    }
    return names;
  }, [members]);

  const markRead = useCallback(
    (list: readonly ChatMessageDto[]) => {
      const newest = newestMessageId(list);
      if (!newest || newest === lastMarkedRef.current) return;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      lastMarkedRef.current = newest;
      client
        .markRead(groupId, newest)
        .then((result) => onUnreadChangeRef.current?.(result.unreadCount))
        .catch(() => {
          lastMarkedRef.current = null;
        });
    },
    [client, groupId],
  );

  // An admin can change the rules while the chat is open. Only the latest answer counts, and a
  // failed check keeps the rules already shown.
  const refreshRules = useCallback(async () => {
    const request = ++rulesRequestRef.current;
    try {
      const effective = await client.getEffectiveRules();
      if (request === rulesRequestRef.current) setRules(effective);
    } catch {
      // Chat Service still enforces the rules on every send.
    }
  }, [client]);

  // The newest page and the rules that apply to this user; again after a reconnect.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      try {
        const [history] = await Promise.all([
          client.listMessages(groupId, { limit: PAGE_SIZE }),
          refreshRules(),
        ]);
        if (cancelled) return;
        setMessages((previous) => mergeMessages(previous, history.items));
        setHasMore(history.hasMore);
        setNextBefore(history.nextBefore);
        setLoadError(null);
      } catch (err) {
        if (!cancelled) setLoadError(err instanceof Error ? err.message : 'Unable to load messages.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [client, groupId, reloadNonce, refreshRules]);

  // Live messages while the tab is open.
  useEffect(() => {
    const socket = new ChatSocket({
      groupId,
      getUrl: async () => {
        let current = sessionRef.current;
        if (!current?.accessToken) return null;
        if (isAccessTokenExpiring(current, 30)) current = await refreshSession();
        return buildChatSocketUrl(apiBaseUrl, current.accessToken);
      },
      onEvent: (event) => setMessages((previous) => mergeMessages(previous, [event.message])),
      onStatus: setStatus,
      onServerError: (message) => setLoadError(message),
      onResubscribed: () => setReloadNonce((n) => n + 1),
    });
    socket.start();
    return () => socket.stop();
  }, [groupId, apiBaseUrl, refreshSession]);

  // Keep the view at the newest message unless the user scrolled up to read; mark it read.
  useEffect(() => {
    const log = logRef.current;
    if (log && stickToBottomRef.current) log.scrollTop = log.scrollHeight;
    if (!loading) markRead(messages);
  }, [messages, loading, markRead]);

  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible') markRead(messages);
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [messages, markRead]);

  // Coming back to the chat picks up a rule changed meanwhile.
  useEffect(() => {
    const onFocus = () => void refreshRules();
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [refreshRules]);

  async function loadOlder() {
    if (!nextBefore || loadingOlder) return;
    setLoadingOlder(true);
    stickToBottomRef.current = false;
    try {
      const page = await client.listMessages(groupId, { before: nextBefore, limit: PAGE_SIZE });
      setMessages((previous) => mergeMessages(previous, page.items));
      setHasMore(page.hasMore);
      setNextBefore(page.nextBefore);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Unable to load older messages.');
    } finally {
      setLoadingOlder(false);
    }
  }

  async function send() {
    const check = checkDraft(draft, rules.maxMessageLength);
    if (!check.ok || sending) return;
    // A retry of the same text after a failure reuses its ID, so it is never stored twice.
    const pending =
      pendingSendRef.current?.body === check.body
        ? pendingSendRef.current
        : { body: check.body, clientMessageId: crypto.randomUUID() };
    pendingSendRef.current = pending;
    setSending(true);
    setSendError(null);
    try {
      const sent = await client.sendMessage(groupId, pending.body, pending.clientMessageId);
      pendingSendRef.current = null;
      stickToBottomRef.current = true;
      setMessages((previous) => mergeMessages(previous, [sent]));
      setDraft('');
    } catch (err) {
      setSendError(err instanceof Error ? err.message : 'Unable to send the message.');
      // Refused: chat may have just been turned off, so show it as read only right away.
      if (err instanceof ChatApiError && err.status === 403) await refreshRules();
    } finally {
      setSending(false);
    }
  }

  async function deleteConfirmed() {
    const target = confirmDelete;
    if (!target) return;
    setDeletingId(target.messageId);
    try {
      const deleted = await client.deleteMessage(groupId, target.messageId);
      setMessages((previous) => mergeMessages(previous, [deleted]));
      setConfirmDelete(null);
    } catch (err) {
      setSendError(err instanceof Error ? err.message : 'Unable to delete the message.');
      setConfirmDelete(null);
    } finally {
      setDeletingId(null);
    }
  }

  return (
    <div className="cu-chat-panel">
      <ChatView
        logRef={logRef}
        onLogScroll={(event) => {
          const log = event.currentTarget;
          stickToBottomRef.current = log.scrollHeight - log.scrollTop - log.clientHeight < 80;
        }}
        messages={messages}
        namesById={namesById}
        currentUserId={currentUserId}
        rules={rules}
        status={status}
        loading={loading}
        loadError={loadError}
        hasMore={hasMore}
        loadingOlder={loadingOlder}
        draft={draft}
        sending={sending}
        sendError={sendError}
        deletingId={deletingId}
        onLoadOlder={() => void loadOlder()}
        onDraftChange={setDraft}
        onSend={() => void send()}
        onDelete={setConfirmDelete}
        onDismissSendError={() => setSendError(null)}
        onRetryLoad={() => {
          setLoadError(null);
          setReloadNonce((n) => n + 1);
        }}
      />
      <Modal
        open={confirmDelete !== null}
        onClose={() => setConfirmDelete(null)}
        title="Delete this message?"
        subtitle="Everyone in the group will see “Message deleted” instead."
        size="sm"
        footer={
          <>
            <Button variant="secondary" size="sm" onClick={() => setConfirmDelete(null)}>
              Keep
            </Button>
            <Button
              variant="danger"
              size="sm"
              loading={deletingId !== null}
              onClick={() => void deleteConfirmed()}
            >
              Delete
            </Button>
          </>
        }
      >
        <p className="cu-chat-confirm-body">{confirmDelete?.body}</p>
      </Modal>
    </div>
  );
}
