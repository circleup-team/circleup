import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type Ref,
  type UIEvent,
} from 'react';
import {
  Alert,
  Avatar,
  Badge,
  Button,
  colourIndex,
  EmptyState,
  Icon,
  Modal,
  PopupMenu,
  type MenuItem,
} from '../../components/ui/index.ts';
import { useAuth } from '../../shared/auth/index.ts';
import { isFlagOn } from '../../shared/flags/index.ts';
import { createChatClient } from './chatClient.ts';
import { findInMessages, toMessageRows } from './chatDisplay.ts';
import {
  advanceRead,
  applyReaction,
  canDeleteMessage,
  characterCount,
  checkDraft,
  DEFAULT_CHAT_RULES,
  formatMessageTime,
  isReadByAll,
  mergeMessages,
  newestMessageId,
  ownReaction,
  quoteFor,
  REACTION_EMOJI,
  senderLabel,
  type ReadPositions,
} from './chatLogic.ts';
import { ChatSocket } from './chatSocket.ts';
import { EmojiPicker } from './EmojiPicker.tsx';
import { ChatApiError, type ChatMessageDto, type ChatSocketStatus, type EffectiveChatRulesDto } from './types.ts';
import { useChatSocketUrl } from './useChatSocketUrl.ts';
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
  /** What the paperclip offers; without it there is no paperclip. */
  attachItems?: readonly MenuItem[];
  /** The message a search jumped to. */
  highlightedId?: string | null;
  /** Shows the button back to the newest message. */
  scrolledUp?: boolean;
  onJumpToNewest?: () => void;
  /** How far the others have read; own messages get two ticks once all have. */
  readPositions?: ReadPositions;
  /** The message being answered, above the composer. */
  replyingTo?: ChatMessageDto | null;
  /** Offers Reply; called with null to stop answering. */
  onReply?: (message: ChatMessageDto | null) => void;
  /** Offers reactions; null takes your emoji off. */
  onReact?: (message: ChatMessageDto, emoji: string | null) => void;
  /** The quote of a reply was clicked. */
  onOpenQuote?: (messageId: string) => void;
}

const NO_READS: ReadPositions = new Map();

const STATUS_TEXT: Record<ChatSocketStatus, string> = {
  connecting: 'Connecting',
  live: 'Live',
  reconnecting: 'Reconnecting',
  offline: 'Offline',
};

/** The time inside a bubble; the day is on the pill above. */
function clockTime(iso: string): string {
  return formatMessageTime(iso, new Date(iso));
}

/** The chat of one group: history, live status and the composer. Holds only which menu is open. */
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
  attachItems,
  highlightedId = null,
  scrolledUp = false,
  onJumpToNewest,
  readPositions = NO_READS,
  replyingTo = null,
  onReply,
  onReact,
  onOpenQuote,
}: ChatViewProps) {
  const [menu, setMenu] = useState<'attach' | 'emoji' | null>(null);
  const [messageMenu, setMessageMenu] = useState<{ message: ChatMessageDto; x: number; y: number } | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const check = checkDraft(draft, rules.maxMessageLength);
  const length = characterCount(draft.trim());
  const nearLimit = length > rules.maxMessageLength * 0.9;

  // The box grows with the text, up to the max-height in chat.css.
  useEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    input.style.height = 'auto';
    input.style.height = `${input.scrollHeight}px`;
  }, [draft]);

  // Ready to type once a message was picked to answer.
  useEffect(() => {
    if (replyingTo) inputRef.current?.focus();
  }, [replyingTo]);

  function insertEmoji(emoji: string) {
    const input = inputRef.current;
    const start = input?.selectionStart ?? draft.length;
    const end = input?.selectionEnd ?? draft.length;
    onDraftChange(draft.slice(0, start) + emoji + draft.slice(end));
    requestAnimationFrame(() => input?.setSelectionRange(start + emoji.length, start + emoji.length));
  }

  function openMessageMenu(message: ChatMessageDto, x: number, y: number) {
    // Kept inside the window: the menu is at most 290 wide and 330 high.
    setMessageMenu({
      message,
      x: Math.max(8, Math.min(x, window.innerWidth - 298)),
      y: Math.max(8, Math.min(y, window.innerHeight - 338)),
    });
  }

  function messageMenuItems(message: ChatMessageDto): MenuItem[] {
    const items: MenuItem[] = [];
    if (onReply) items.push({ id: 'reply', label: 'Reply', icon: 'reply', onSelect: () => onReply(message) });
    items.push({
      id: 'copy',
      label: 'Copy text',
      icon: 'copy',
      onSelect: () => void navigator.clipboard?.writeText(message.body ?? '').catch(() => undefined),
    });
    if (isFlagOn('SOON_FORWARD_MESSAGE')) items.push({ id: 'forward', label: 'Forward', icon: 'forward', soon: true });
    if (isFlagOn('SOON_PIN_MESSAGE')) items.push({ id: 'pin', label: 'Pin', icon: 'bookmark', soon: true });
    if (message.senderId === currentUserId && isFlagOn('SOON_EDIT_MESSAGE')) {
      items.push({ id: 'edit', label: 'Edit', icon: 'edit', soon: true });
    }
    if (onDelete && canDeleteMessage(message, currentUserId)) {
      items.push({ id: 'delete', label: 'Delete', icon: 'trash', danger: true, onSelect: () => onDelete(message) });
    }
    return items;
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    // Enter sends, Shift+Enter starts a new line; not while an IME is composing.
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      if (check.ok && !sending) onSend();
    }
    if (event.key === 'Escape' && replyingTo) onReply?.(null);
  }

  function renderMessage(message: ChatMessageDto, first: boolean, last: boolean) {
    if (message.type === 'SYSTEM') {
      return (
        <li className="cu-chat-system">
          <span>{message.deleted ? 'Message deleted' : message.body}</span>
          <time dateTime={message.createdAt}>{clockTime(message.createdAt)}</time>
        </li>
      );
    }
    const own = Boolean(currentUserId) && message.senderId === currentUserId;
    const sender = senderLabel(message, namesById, currentUserId);
    const quote = quoteFor(message, messages);
    const read = own && isReadByAll(message, readPositions);
    return (
      <li
        id={`cu-msg-${message.messageId}`}
        className={[
          'cu-chat-msg',
          own ? 'cu-chat-msg-own' : '',
          message.deleted ? 'cu-chat-msg-deleted' : '',
          first ? 'cu-chat-msg-first' : '',
          last ? 'cu-chat-msg-last' : '',
          highlightedId === message.messageId ? 'cu-chat-msg-found' : '',
        ]
          .filter(Boolean)
          .join(' ')}
        onContextMenu={(event) => {
          if (message.deleted) return;
          event.preventDefault();
          openMessageMenu(message, event.clientX, event.clientY);
        }}
      >
        {!own && last && (
          <span className="cu-chat-msg-avatar">
            <Avatar id={message.senderId ?? ''} name={sender} size={34} />
          </span>
        )}
        <div className="cu-chat-bubble">
          <span className={own || !first ? 'cu-sr-only' : `cu-chat-msg-sender cu-name-${colourIndex(message.senderId ?? '')}`}>
            {sender}
          </span>
          {quote && (
            <button
              type="button"
              className={`cu-chat-quote cu-name-${colourIndex(quote.senderId ?? '')}`}
              aria-label={`Reply to ${senderLabel(quote, namesById, currentUserId)}. Go to that message`}
              onClick={() => onOpenQuote?.(quote.messageId)}
            >
              <strong>{senderLabel(quote, namesById, currentUserId)}</strong>
              <span>{quote.deleted ? 'Message deleted' : quote.body}</span>
            </button>
          )}
          <p className="cu-chat-msg-body">
            {message.deleted ? 'Message deleted' : message.body}
            <span className="cu-chat-msg-meta">
              <time dateTime={message.createdAt}>{clockTime(message.createdAt)}</time>
              {own && !message.deleted && (
                <span className="cu-chat-tick" title={read ? 'Read by everyone' : 'Sent'}>
                  <Icon name={read ? 'checks' : 'check'} size={16} />
                  <span className="cu-sr-only">{read ? 'Read by everyone' : 'Sent'}</span>
                </span>
              )}
            </span>
          </p>
          {!message.deleted && message.reactions && message.reactions.length > 0 && (
            <div className="cu-chat-reactions">
              {message.reactions.map(({ emoji, userIds }) => {
                const mine = Boolean(currentUserId) && userIds.includes(currentUserId!);
                const who = userIds.map((senderId) => senderLabel({ senderId }, namesById, currentUserId)).join(', ');
                return (
                  <button
                    key={emoji}
                    type="button"
                    className={mine ? 'cu-chat-reaction cu-chat-reaction-mine' : 'cu-chat-reaction'}
                    aria-pressed={mine}
                    aria-label={`${emoji} ${who}`}
                    title={who}
                    disabled={!onReact}
                    onClick={() => onReact?.(message, mine ? null : emoji)}
                  >
                    {emoji} {userIds.length}
                  </button>
                );
              })}
            </div>
          )}
        </div>
        {!message.deleted && (
          <span className="cu-chat-msg-actions">
            <button
              type="button"
              aria-label="Message options"
              aria-haspopup="menu"
              onClick={(event) => {
                const box = event.currentTarget.getBoundingClientRect();
                openMessageMenu(message, box.left, box.bottom + 4);
              }}
            >
              <Icon name="down" size={18} />
            </button>
            {onDelete && canDeleteMessage(message, currentUserId) && (
              <button
                type="button"
                aria-label="Delete message"
                disabled={deletingId === message.messageId}
                onClick={() => onDelete(message)}
              >
                <Icon name="trash" size={16} />
              </button>
            )}
          </span>
        )}
      </li>
    );
  }

  return (
    <section className="cu-chat" aria-label="Group chat">
      <div className={['cu-chat-head', status === 'live' ? 'cu-chat-head-live' : ''].filter(Boolean).join(' ')}>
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

        {loading && messages.length === 0 && <p className="cu-chat-hint cu-chat-note">Loading messages…</p>}

        {!loading && !loadError && messages.length === 0 && (
          <div className="cu-chat-empty">
            <EmptyState title="No messages yet" description="Say hello to the group." />
          </div>
        )}

        <ol className="cu-chat-list">
          {toMessageRows(messages, now).map(({ message, dayLabel, first, last }) => (
            <Fragment key={message.messageId}>
              {dayLabel && (
                <li className="cu-chat-day">
                  <span>{dayLabel}</span>
                </li>
              )}
              {renderMessage(message, first, last)}
            </Fragment>
          ))}
        </ol>
      </div>

      {scrolledUp && (
        <button type="button" className="cu-chat-newest" aria-label="Go to the newest message" onClick={onJumpToNewest}>
          <Icon name="down" size={26} />
        </button>
      )}

      {messageMenu && (
        <PopupMenu
          label="Message"
          className="cu-chat-msg-menu"
          style={{ left: messageMenu.x, top: messageMenu.y }}
          items={messageMenuItems(messageMenu.message)}
          header={
            onReact && (
              <div className="cu-chat-react-row">
                {REACTION_EMOJI.map((emoji) => {
                  const mine = ownReaction(messageMenu.message, currentUserId) === emoji;
                  return (
                    <button
                      key={emoji}
                      type="button"
                      aria-label={`React with ${emoji}`}
                      aria-pressed={mine}
                      onClick={() => {
                        setMessageMenu(null);
                        onReact(messageMenu.message, mine ? null : emoji);
                      }}
                    >
                      {emoji}
                    </button>
                  );
                })}
              </div>
            )
          }
          onClose={() => setMessageMenu(null)}
        />
      )}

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
          <span
            id="cu-chat-count"
            className={
              !check.ok && check.error ? 'cu-chat-count cu-chat-count-over' : nearLimit ? 'cu-chat-count' : 'cu-sr-only'
            }
          >
            {!check.ok && check.error
              ? check.error
              : nearLimit
                ? `${length} / ${rules.maxMessageLength}`
                : 'Enter to send, Shift+Enter for a new line'}
          </span>
          {replyingTo && (
            <div className={`cu-chat-reply cu-name-${colourIndex(replyingTo.senderId ?? '')}`}>
              <Icon name="reply" size={22} />
              <div className="cu-chat-reply-text">
                <strong>Reply to {senderLabel(replyingTo, namesById, currentUserId)}</strong>
                <span>{replyingTo.body}</span>
              </div>
              <button type="button" className="cu-icon-btn" aria-label="Cancel reply" onClick={() => onReply?.(null)}>
                <Icon name="close" size={20} />
              </button>
            </div>
          )}
          <div className="cu-chat-composer-row">
            <div className="cu-chat-composer-box">
              <button
                type="button"
                className="cu-icon-btn"
                aria-label="Emoji"
                aria-expanded={menu === 'emoji'}
                onClick={() => setMenu(menu === 'emoji' ? null : 'emoji')}
              >
                <Icon name="smile" size={24} />
              </button>
              <label className="cu-sr-only" htmlFor="cu-chat-draft">
                Message
              </label>
              <textarea
                ref={inputRef}
                id="cu-chat-draft"
                className="cu-chat-input"
                rows={1}
                placeholder="Message"
                value={draft}
                aria-invalid={!check.ok && check.error !== null}
                aria-describedby="cu-chat-count"
                onChange={(event) => onDraftChange(event.target.value)}
                onKeyDown={handleKeyDown}
              />
              {attachItems && (
                <button
                  type="button"
                  className="cu-icon-btn"
                  aria-label="Attach"
                  aria-haspopup="menu"
                  aria-expanded={menu === 'attach'}
                  onClick={() => setMenu(menu === 'attach' ? null : 'attach')}
                >
                  <Icon name="attach" size={24} />
                </button>
              )}
              {menu === 'attach' && attachItems && (
                <PopupMenu
                  label="Attach"
                  className="cu-chat-attach-menu"
                  items={attachItems}
                  onClose={() => setMenu(null)}
                />
              )}
              {menu === 'emoji' && <EmojiPicker onPick={insertEmoji} onClose={() => setMenu(null)} />}
            </div>
            {draft.trim() || !isFlagOn('SOON_VOICE_MESSAGES') ? (
              <button
                type="submit"
                className="cu-chat-send"
                aria-label="Send message"
                aria-busy={sending}
                disabled={!check.ok || sending}
              >
                <Icon name="send" size={26} />
              </button>
            ) : (
              <button type="button" className="cu-chat-send" aria-label="Voice message, coming soon" title="Coming soon" disabled>
                <Icon name="mic" size={26} />
              </button>
            )}
          </div>
        </form>
      ) : (
        <p className="cu-chat-readonly">
          Sending messages is turned off for your region or organization. You can still read the chat.
        </p>
      )}
    </section>
  );
}

interface ChatSearchProps {
  messages: readonly ChatMessageDto[];
  namesById: ReadonlyMap<string, string>;
  currentUserId: string | null;
  onPick: (messageId: string) => void;
  onClose: () => void;
}

/** Search in the messages loaded so far; a result jumps to its message. */
function ChatSearch({ messages, namesById, currentUserId, onPick, onClose }: ChatSearchProps) {
  const [query, setQuery] = useState('');
  const results = findInMessages(messages, query);
  return (
    <div className="cu-chat-search" role="search">
      <div className="cu-chat-search-row">
        <Icon name="search" size={18} />
        <input
          type="search"
          autoFocus
          aria-label="Search messages"
          placeholder="Search messages"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Escape') onClose();
            if (event.key === 'Enter' && results[0]) onPick(results[0].messageId);
          }}
        />
        <button type="button" className="cu-icon-btn" aria-label="Close search" onClick={onClose}>
          <Icon name="close" />
        </button>
      </div>
      {query.trim() && (
        <div className="cu-chat-search-results">
          {results.length === 0 && <p>No loaded messages match.</p>}
          {results.map((message) => (
            <button key={message.messageId} type="button" onClick={() => onPick(message.messageId)}>
              <strong>{senderLabel(message, namesById, currentUserId)}</strong>
              <time dateTime={message.createdAt}>{formatMessageTime(message.createdAt)}</time>
              <span>{message.body}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export interface GroupChatPanelProps {
  groupId: string;
  members: readonly ChatMember[];
  /** Called with 0 whenever the chat is marked read, so the tab badge can clear. */
  onUnreadChange?: (count: number) => void;
  /** Called with the newest message whenever it changes, for the group list. */
  onLastMessage?: (message: ChatMessageDto) => void;
  /** Called with the names of the members who are writing now. */
  onTypingChange?: (names: string[]) => void;
  attachItems?: readonly MenuItem[];
  searchOpen?: boolean;
  onCloseSearch?: () => void;
}

const PAGE_SIZE = 50;
/** A jump to an old message loads at most this many pages of 100 to reach it. */
const MAX_JUMP_PAGES = 30;

/** Someone counts as writing for this long after their last TYPING event (sent every 3 s). */
const TYPING_SHOWN_MS = 5_000;

/** Unsent text per user and group, so opening Expenses or another group does not lose it. */
const drafts = new Map<string, string>();

/**
 * The Chat tab of a group (D-22): loads the newest messages, follows the chat live on
 * {@code /ws/chat}, marks what is shown as read, and sends and deletes messages.
 */
export function GroupChatPanel({
  groupId,
  members,
  onUnreadChange,
  onLastMessage,
  onTypingChange,
  attachItems,
  searchOpen = false,
  onCloseSearch,
}: GroupChatPanelProps) {
  const { authorizedFetch, apiBaseUrl, user } = useAuth();
  const getSocketUrl = useChatSocketUrl();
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
  const draftKey = `${currentUserId}:${groupId}`;
  const [draft, setDraftState] = useState(() => drafts.get(draftKey) ?? '');
  const [scrolledUp, setScrolledUp] = useState(false);
  const [foundId, setFoundId] = useState<string | null>(null);
  const [replyingTo, setReplyingTo] = useState<ChatMessageDto | null>(null);
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<ChatMessageDto | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);

  const [reads, setReads] = useState<ReadPositions>(NO_READS);
  const [typingIds, setTypingIds] = useState<readonly string[]>([]);

  const logRef = useRef<HTMLDivElement | null>(null);
  const stickToBottomRef = useRef(true);
  const pendingJumpRef = useRef<string | null>(null);
  const lastMarkedRef = useRef<string | null>(null);
  const pendingSendRef = useRef<{ body: string; replyToId?: string; clientMessageId: string } | null>(null);
  const rulesRequestRef = useRef(0);
  const onUnreadChangeRef = useRef(onUnreadChange);
  const onLastMessageRef = useRef(onLastMessage);
  const onTypingChangeRef = useRef(onTypingChange);
  const socketRef = useRef<ChatSocket | null>(null);

  useEffect(() => {
    onUnreadChangeRef.current = onUnreadChange;
    onLastMessageRef.current = onLastMessage;
    onTypingChangeRef.current = onTypingChange;
  }, [onUnreadChange, onLastMessage, onTypingChange]);

  const setDraft = useCallback(
    (text: string) => {
      if (text) drafts.set(draftKey, text);
      else drafts.delete(draftKey);
      setDraftState(text);
    },
    [draftKey],
  );

  const lastMessage = messages[messages.length - 1];
  useEffect(() => {
    if (lastMessage) onLastMessageRef.current?.(lastMessage);
  }, [lastMessage]);

  const namesById = useMemo(() => {
    const names = new Map<string, string>();
    for (const member of members) {
      // A current member whose name is not known yet is still a member, not a former one.
      const name = member.displayName?.trim().replace(/\s*\(You\)$/, '');
      names.set(member.userId, name && name !== 'Unknown member' ? name : 'Group member');
    }
    return names;
  }, [members]);

  useEffect(() => {
    onTypingChangeRef.current?.(typingIds.map((id) => namesById.get(id) ?? 'Someone'));
  }, [typingIds, namesById]);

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

  // How far the others have read; again after a reconnect and when someone joins or leaves.
  const memberKey = useMemo(() => members.map((member) => member.userId).sort().join(), [members]);
  useEffect(() => {
    if (!isFlagOn('FEATURE_READ_TICKS')) return;
    let cancelled = false;
    client
      .getReads(groupId)
      .then((result) => {
        if (cancelled) return;
        // Keeps a position that a live event moved further while this was loading.
        setReads((previous) => {
          let next: ReadPositions = new Map(result.members.map((member) => [member.userId, member.lastReadAt]));
          for (const [userId, readAt] of previous) if (readAt) next = advanceRead(next, userId, readAt);
          return next;
        });
      })
      .catch(() => undefined); // One tick stays: "sent" is still true.
    return () => {
      cancelled = true;
    };
  }, [client, groupId, reloadNonce, memberKey]);

  // Live messages while the tab is open.
  useEffect(() => {
    const typingTimers = new Map<string, ReturnType<typeof setTimeout>>();
    const stopTyping = (userId: string) => {
      clearTimeout(typingTimers.get(userId));
      typingTimers.delete(userId);
      setTypingIds((ids) => (ids.includes(userId) ? ids.filter((id) => id !== userId) : ids));
    };
    const socket = new ChatSocket({
      groupId,
      getUrl: getSocketUrl,
      onEvent: ({ type, message }) => {
        setMessages((previous) => mergeMessages(previous, [message]));
        // Whoever writes has read what came before.
        if (type === 'MESSAGE' && message.senderId) {
          const { senderId, createdAt } = message;
          stopTyping(senderId);
          setReads((previous) => advanceRead(previous, senderId, createdAt));
        }
      },
      onRead: ({ userId, lastReadAt }) => setReads((previous) => advanceRead(previous, userId, lastReadAt)),
      onTyping: ({ userId }) => {
        clearTimeout(typingTimers.get(userId));
        typingTimers.set(userId, setTimeout(() => stopTyping(userId), TYPING_SHOWN_MS));
        setTypingIds((ids) => (ids.includes(userId) ? ids : [...ids, userId]));
      },
      onReaction: (event) => setMessages((previous) => applyReaction(previous, event)),
      onStatus: setStatus,
      onServerError: (message) => setLoadError(message),
      onResubscribed: () => setReloadNonce((n) => n + 1),
    });
    socketRef.current = socket;
    socket.start();
    return () => {
      socketRef.current = null;
      socket.stop();
      typingTimers.forEach((timer) => clearTimeout(timer));
      setTypingIds([]);
    };
  }, [groupId, getSocketUrl]);

  // Keep the view at the newest message unless the user scrolled up to read; mark it read.
  useEffect(() => {
    const log = logRef.current;
    if (log && stickToBottomRef.current) log.scrollTop = log.scrollHeight;
    if (!loading) markRead(messages);
  }, [messages, loading, markRead]);

  // The bar above the composer takes room from the list.
  useEffect(() => {
    const log = logRef.current;
    if (log && stickToBottomRef.current) log.scrollTop = log.scrollHeight;
  }, [replyingTo]);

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

  function jumpToNewest() {
    stickToBottomRef.current = true;
    const log = logRef.current;
    log?.scrollTo({ top: log.scrollHeight, behavior: 'smooth' });
  }

  function jumpToMessage(messageId: string) {
    stickToBottomRef.current = false;
    setFoundId(messageId);
    const shown = document.getElementById(`cu-msg-${messageId}`);
    if (shown) shown.scrollIntoView({ block: 'center' });
    else void loadUntil(messageId);
  }

  /** Loads older messages until {@code messageId} is there; the effect below then scrolls to it. */
  async function loadUntil(messageId: string) {
    if (loadingOlder) return;
    setLoadingOlder(true);
    try {
      let before = nextBefore;
      for (let page = 0; before && page < MAX_JUMP_PAGES; page += 1) {
        const older = await client.listMessages(groupId, { before, limit: 100 });
        const found = older.items.some((message) => message.messageId === messageId);
        if (found) pendingJumpRef.current = messageId;
        setMessages((previous) => mergeMessages(previous, older.items));
        setHasMore(older.hasMore);
        setNextBefore(older.nextBefore);
        if (found) return;
        before = older.nextBefore;
      }
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Unable to load older messages.');
    } finally {
      setLoadingOlder(false);
    }
  }

  useEffect(() => {
    const messageId = pendingJumpRef.current;
    const shown = messageId && document.getElementById(`cu-msg-${messageId}`);
    if (!shown) return;
    pendingJumpRef.current = null;
    shown.scrollIntoView({ block: 'center' });
  }, [messages]);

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
      pendingSendRef.current?.body === check.body && pendingSendRef.current.replyToId === replyingTo?.messageId
        ? pendingSendRef.current
        : { body: check.body, replyToId: replyingTo?.messageId, clientMessageId: crypto.randomUUID() };
    pendingSendRef.current = pending;
    setSending(true);
    setSendError(null);
    try {
      const sent = await client.sendMessage(groupId, pending.body, pending.clientMessageId, pending.replyToId);
      pendingSendRef.current = null;
      stickToBottomRef.current = true;
      setMessages((previous) => mergeMessages(previous, [sent]));
      setDraft('');
      setReplyingTo(null);
    } catch (err) {
      setSendError(err instanceof Error ? err.message : 'Unable to send the message.');
      // Refused: chat may have just been turned off, so show it as read only right away.
      if (err instanceof ChatApiError && err.status === 403) await refreshRules();
    } finally {
      setSending(false);
    }
  }

  async function react(message: ChatMessageDto, emoji: string | null) {
    if (!currentUserId) return;
    const before = ownReaction(message, currentUserId);
    const show = (shown: string | null) =>
      setMessages((previous) => applyReaction(previous, { messageId: message.messageId, userId: currentUserId, emoji: shown }));
    // Shown at once, and put back if Chat Service refuses.
    show(emoji);
    try {
      await client.react(groupId, message.messageId, emoji);
    } catch (err) {
      show(before);
      setSendError(err instanceof Error ? err.message : 'Unable to react to the message.');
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
      {searchOpen && (
        <ChatSearch
          messages={messages}
          namesById={namesById}
          currentUserId={currentUserId}
          onPick={jumpToMessage}
          onClose={() => {
            setFoundId(null);
            onCloseSearch?.();
          }}
        />
      )}
      <ChatView
        logRef={logRef}
        onLogScroll={(event) => {
          const log = event.currentTarget;
          const fromBottom = log.scrollHeight - log.scrollTop - log.clientHeight;
          stickToBottomRef.current = fromBottom < 80;
          setScrolledUp(fromBottom > 300);
        }}
        attachItems={attachItems}
        highlightedId={foundId}
        scrolledUp={scrolledUp}
        onJumpToNewest={jumpToNewest}
        readPositions={reads}
        replyingTo={replyingTo}
        onReply={isFlagOn('FEATURE_MESSAGE_REPLIES') ? setReplyingTo : undefined}
        onReact={
          isFlagOn('FEATURE_MESSAGE_REACTIONS') && rules.chatEnabled
            ? (message, emoji) => void react(message, emoji)
            : undefined
        }
        onOpenQuote={jumpToMessage}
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
        onDraftChange={(text) => {
          setDraft(text);
          if (text.trim() && isFlagOn('FEATURE_TYPING_INDICATOR')) socketRef.current?.typing();
        }}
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
