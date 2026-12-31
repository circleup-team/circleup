import {
  Fragment,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type Ref,
  type UIEvent,
} from 'react';
import {
  Alert,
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
import { UserAvatar } from '../../shared/photos/index.ts';
import {
  createPhotoThumbnailBlob,
  encryptMediaBytes,
  encryptThumbnailBytes,
  useE2ee,
  type DecryptedMessagePayload,
  type EncryptedAttachmentMeta,
} from '../e2ee/index.ts';
import { useChatEvents } from '../events/useChatEvents.ts';
import { ExpenseDetailModal } from '../expenses/ExpenseDetailModal.tsx';
import { createExpensesClient } from '../expenses/expensesClient.ts';
import { useExpenseActions } from '../expenses/useExpenseActions.tsx';
import { useGroupExpenses, useGroupPayments } from '../expenses/useGroupExpenses.ts';
import type { PaymentRuleState } from '../payments/onlinePayments.ts';
import { createPaymentsClient } from '../payments/paymentsClient.ts';
import { MessageContent, SystemMessage, type CardHost } from './cards/index.ts';
import { createChatClient } from './chatClient.ts';
import { captureVideoFrame, videoMimeType } from './videoAttachment.ts';
import { toMessageRows } from './chatDisplay.ts';
import {
  advanceRead,
  applyOptimisticPollVote,
  applyPollUpdate,
  applyReaction,
  applyViewOnceOpened,
  canDeleteMessage,
  canEditMessage,
  canForwardMessage,
  canPinMessage,
  characterCount,
  checkDraft,
  DEFAULT_CHAT_RULES,
  formatFileSize,
  isPinned,
  isReadByAll,
  keepOwnVotes,
  latestPinnedMessage,
  mergeMessages,
  messagePreviewText,
  newestMessageId,
  ownReaction,
  quoteFor,
  REACTION_EMOJI,
  senderLabel,
  typingNames,
  type ReadPositions,
  type TypingParticipant,
} from './chatLogic.ts';
import { ChatSearch } from './ChatSearch.tsx';
import { ChatSocket, TYPING_INTERVAL_MS } from './chatSocket.ts';
import { CreatePollModal } from './CreatePollModal.tsx';
import { EmojiPicker } from './EmojiPicker.tsx';
import { ForwardMessageModal } from './ForwardMessageModal.tsx';
import { emitGroupListEvent } from '../groups/groupListEvents.ts';
import { PinDurationModal, PinnedListModal } from './PinModals.tsx';
import {
  ChatApiError,
  type ChatAccessDto,
  type ChatAttachmentKind,
  type ChatMessageDto,
  type ChatMessageType,
  type ChatSocketStatus,
  type ChatTypingActivity,
  type CreatePollRequest,
  type EffectiveChatRulesDto,
  type PinDuration,
  type SlowModeQueueDto,
} from './types.ts';
import { useChatSocketUrl } from './useChatSocketUrl.ts';
import { useFileDrop } from './useFileDrop.ts';
import { useVoiceRecorder, type VoiceControls } from './useVoiceRecorder.ts';
import { VoiceComposer } from './VoiceComposer.tsx';
import type { VoiceClip } from './voiceRecorder.ts';
import './chat.css';

/** A group member as the chat needs it: who wrote a message. */
export interface ChatMember {
  userId: string;
  displayName?: string | null;
  role?: 'OWNER' | 'ADMIN' | 'MEMBER';
}

/** A file selected from disk waiting to be uploaded and sent. */
export type ChatAttachmentPickerKind = ChatAttachmentKind | 'VIDEO' | 'MEDIA';

export interface StagedAttachment {
  id: string;
  file: File;
  kind: ChatAttachmentKind;
  previewUrl: string | null;
  viewOnce?: boolean;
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
  /** Records or toggles a vote on a poll option. */
  onVotePoll?: (message: ChatMessageDto, optionId: string) => void;
  /** Lets cards load their live data. */
  cardHost?: CardHost;
  /** The quote of a reply was clicked. */
  onOpenQuote?: (messageId: string) => void;
  /** Files and photos staged above the composer before sending, one message each. */
  stagedAttachments?: readonly StagedAttachment[];
  onUnstageAttachment?: (id: string) => void;
  onToggleStagedViewOnce?: (id: string) => void;
  onPickAttachment?: (kind: ChatAttachmentPickerKind) => void;
  /** Recording voice messages; without it there is no microphone button. */
  voice?: VoiceControls;
  /** Newest pinned message shown in the banner under the chat header. */
  pinnedMessage?: ChatMessageDto | null;
  /** Whether the viewer can pin or unpin messages (owner/admin). */
  canPin?: boolean;
  /** Message currently being edited in the composer; null otherwise. */
  editingMessage?: ChatMessageDto | null;
  /** Starts or cancels editing a message. */
  onEdit?: (message: ChatMessageDto | null) => void;
  /** Pins or unpins a message. */
  onPinToggle?: (message: ChatMessageDto) => void;
  /** Opens forwarding picker for a message. */
  onForward?: (message: ChatMessageDto) => void;
  /** Clicking the pinned bar jumps to the pinned message. */
  onOpenPinned?: (messageId: string) => void;
  /** 'GROUP' (default) or 'DIRECT' 1:1 personal conversation. */
  conversationKind?: 'GROUP' | 'DIRECT';
  /** Neutral explanation shown above the disabled composer when sending is blocked. */
  readOnlyReason?: string | null;
  /** Empty-state description override. */
  emptyDescription?: string;
  /** Opens the list of everything that is pinned. */
  onShowPinnedList?: () => void;
  /** The members who are writing now, shown as a bubble after the newest message. */
  typing?: readonly ChatTyper[];
  /** Group owner may delete any non-SYSTEM message (#8). */
  canModerateDelete?: boolean;
  /** Allows voting in active polls even when general chat is locked (disabled when muted). */
  canVotePoll?: boolean;
  /** Controls voice recording button per #10 allowMemberVoice. */
  canSendVoice?: boolean;
  /** Configured slow mode interval in seconds for non-owners (#13). */
  slowModeSeconds?: number;
  /** Remaining cooldown seconds until next direct send (#13). */
  remainingCooldownSeconds?: number;
  /** Stacked pending slow-mode messages waiting for 1-by-1 release (#13). */
  queuedMessages?: readonly SlowModeQueueDto[];
  /** Cancels one queued message from the sender's stack. */
  onCancelQueued?: (queueId: string) => void;
  /** Current epoch ms used to render live queue release timers. */
  queueClockMs?: number;
}

export interface ChatTyper {
  userId: string;
  name: string;
  activity?: ChatTypingActivity;
}

const NO_READS: ReadPositions = new Map();

const STATUS_TEXT: Record<ChatSocketStatus, string> = {
  connecting: 'Connecting',
  live: 'Live',
  reconnecting: 'Reconnecting',
  offline: 'Offline',
};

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
  onVotePoll,
  cardHost,
  onOpenQuote,
  stagedAttachments = [],
  onUnstageAttachment,
  onToggleStagedViewOnce,
  onPickAttachment,
  pinnedMessage = null,
  canPin = false,
  editingMessage = null,
  onEdit,
  onPinToggle,
  onForward,
  onOpenPinned,
  conversationKind = 'GROUP',
  readOnlyReason = null,
  emptyDescription,
  onShowPinnedList,
  typing = [],
  voice,
  canModerateDelete = false,
  canVotePoll,
  canSendVoice = true,
  slowModeSeconds = 0,
  remainingCooldownSeconds = 0,
  queuedMessages = [],
  onCancelQueued,
  queueClockMs,
}: ChatViewProps) {
  const [menu, setMenu] = useState<'attach' | 'emoji' | null>(null);
  const [messageMenu, setMessageMenu] = useState<{ message: ChatMessageDto; x: number; y: number } | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const rulesWritable =
    rules.chatEnabled && (conversationKind !== 'DIRECT' || rules.directMessagesEnabled !== false);
  const canWrite = rulesWritable && !readOnlyReason;
  const effectiveReply = canWrite ? onReply : undefined;
  const recording = voice !== undefined && voice.phase !== 'idle';
  const effectiveEdit = canWrite && !recording ? onEdit : undefined;
  const effectivePin = canWrite ? onPinToggle : undefined;
  const effectiveReact = canWrite ? onReact : undefined;
  const effectiveVotePoll = (canVotePoll ?? canWrite) ? onVotePoll : undefined;
  const resolvedQueueClockMs = queueClockMs ?? now?.getTime() ?? 0;
  const check = checkDraft(draft, rules.maxMessageLength);
  const hasStaged = stagedAttachments.length > 0;
  const canSend = hasStaged ? (check.ok || check.error === null) : check.ok;
  const length = characterCount(draft.trim());
  const nearLimit = length > rules.maxMessageLength * 0.9;

  // The box grows with the text, up to the max-height in chat.css.
  useEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    input.style.height = 'auto';
    input.style.height = `${input.scrollHeight}px`;
  }, [draft]);

  // Ready to type once a message was picked to answer or edit.
  useEffect(() => {
    if (replyingTo || editingMessage) inputRef.current?.focus();
  }, [replyingTo, editingMessage]);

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
    if (effectiveReply) items.push({ id: 'reply', label: 'Reply', icon: 'reply', onSelect: () => effectiveReply(message) });
    // The body of a card is only its preview; attachments may have no caption.
    if (!message.referenceId && message.body) {
      items.push({
        id: 'copy',
        label: 'Copy text',
        icon: 'copy',
        onSelect: () => void navigator.clipboard?.writeText(message.body ?? '').catch(() => undefined),
      });
    }
    if (onForward && canForwardMessage(message)) {
      items.push({ id: 'forward', label: 'Forward', icon: 'forward', onSelect: () => onForward(message) });
    }
    if (effectivePin && canPinMessage(message, canPin)) {
      items.push({
        id: 'pin',
        label: isPinned(message) ? 'Unpin' : 'Pin',
        icon: 'bookmark',
        onSelect: () => effectivePin(message),
      });
    }
    if (effectiveEdit && canEditMessage(message, currentUserId)) {
      items.push({ id: 'edit', label: 'Edit', icon: 'edit', onSelect: () => effectiveEdit(message) });
    }
    if (onDelete && canDeleteMessage(message, currentUserId, canModerateDelete)) {
      items.push({ id: 'delete', label: 'Delete', icon: 'trash', danger: true, onSelect: () => onDelete(message) });
    }
    return items;
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    // Enter sends, Shift+Enter starts a new line; not while an IME is composing.
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      if (canSend && !sending) onSend();
    }
    if (event.key === 'Escape') {
      if (editingMessage) onEdit?.(null);
      else if (replyingTo) onReply?.(null);
    }
  }

  function renderMessage(message: ChatMessageDto, first: boolean, last: boolean) {
    if (message.type === 'SYSTEM') {
      return <SystemMessage message={message} />;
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
        {!own && last && conversationKind !== 'DIRECT' && (
          <span className="cu-chat-msg-avatar">
            <UserAvatar id={message.senderId ?? ''} name={sender} size={34} />
          </span>
        )}
        <div className="cu-chat-bubble">
          <span className={own || !first || conversationKind === 'DIRECT' ? 'cu-sr-only' : `cu-chat-msg-sender cu-name-${colourIndex(message.senderId ?? '')}`}>
            {sender}
          </span>
          {!message.deleted && message.forwardedFromGroupId && (
            <div className="cu-chat-forwarded">
              <Icon name="forward" size={13} />
              <span>Forwarded</span>
            </div>
          )}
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
          <MessageContent
            message={message}
            own={own}
            read={read}
            chatEnabled={canWrite}
            host={cardHost}
            onVotePoll={effectiveVotePoll}
          />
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
                    disabled={!effectiveReact}
                    onClick={() => effectiveReact?.(message, mine ? null : emoji)}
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
            {onDelete && canDeleteMessage(message, currentUserId, canModerateDelete) && (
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
    <section
      className={conversationKind === 'DIRECT' ? 'cu-chat cu-chat-direct' : 'cu-chat'}
      aria-label={conversationKind === 'DIRECT' ? 'Direct chat' : 'Group chat'}
    >
      <div className={['cu-chat-head', status === 'live' ? 'cu-chat-head-live' : ''].filter(Boolean).join(' ')}>
        <span className={`cu-chat-status cu-chat-status-${status}`} role="status">
          <span className="cu-chat-status-dot" aria-hidden="true" />
          {STATUS_TEXT[status]}
        </span>
        {!canWrite && <Badge tone="warning">Read only</Badge>}
      </div>

      {pinnedMessage && !pinnedMessage.deleted && (
        <div className="cu-chat-pinned-bar" role="region" aria-label="Pinned message">
          <button
            type="button"
            className="cu-chat-pinned-jump"
            onClick={() => (onOpenPinned ?? onOpenQuote)?.(pinnedMessage.messageId)}
          >
            <Icon name="bookmark" size={16} />
            <span className="cu-chat-pinned-text">
              <strong>Pinned message</strong>
              <span>{messagePreviewText(pinnedMessage)}</span>
            </span>
          </button>
          {onShowPinnedList && (
            <button
              type="button"
              className="cu-icon-btn cu-chat-pinned-unpin"
              aria-label="Show all pinned messages"
              onClick={onShowPinnedList}
            >
              <Icon name="list" size={18} />
            </button>
          )}
          {canPin && effectivePin && (
            <button
              type="button"
              className="cu-icon-btn cu-chat-pinned-unpin"
              aria-label="Unpin message"
              onClick={() => effectivePin(pinnedMessage)}
            >
              <Icon name="close" size={16} />
            </button>
          )}
        </div>
      )}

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
            <EmptyState
              title="No messages yet"
              description={
                emptyDescription ??
                (conversationKind === 'DIRECT' ? 'Say hello to start chatting.' : 'Say hello to the group.')
              }
            />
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

        {/* The header says the same in words, for screen readers too. */}
        {typing.length > 0 && (() => {
          const allRecording = typing.every((item) => item.activity === 'recording');
          return (
            <div className="cu-chat-typing" aria-hidden="true">
              {conversationKind !== 'DIRECT' && <UserAvatar id={typing[0].userId} name={typing[0].name} size={34} />}
              <span className="cu-chat-typing-bubble">
                {conversationKind !== 'DIRECT' && (
                  <span className={`cu-chat-typing-name cu-name-${colourIndex(typing[0].userId)}`}>
                    {typingNames(typing)}
                  </span>
                )}
                {allRecording ? (
                  <span className="cu-chat-typing-recording">
                    <Icon name="mic" size={14} />
                    <span>recording audio…</span>
                  </span>
                ) : (
                  <span className="cu-chat-typing-dots">
                    <i />
                    <i />
                    <i />
                  </span>
                )}
              </span>
            </div>
          );
        })()}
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
            effectiveReact && (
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
                        effectiveReact(messageMenu.message, mine ? null : emoji);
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

      {canWrite ? (
        <form
          className="cu-chat-composer"
          onSubmit={(event) => {
            event.preventDefault();
            if (canSend && !sending && !recording) onSend();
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
          {hasStaged && (
            <div className="cu-chat-staged-list">
              {stagedAttachments.map(({ id, file, kind, previewUrl, viewOnce }) => {
                const isVideo = Boolean(videoMimeType({ kind, contentType: file.type, fileName: file.name }));
                const canViewOnce = kind === 'IMAGE' || isVideo;
                return (
                  <div key={id} className="cu-chat-staged">
                    {previewUrl ? (
                      <img src={previewUrl} alt="" className="cu-chat-staged-thumb" />
                    ) : (
                      <span className="cu-chat-staged-icon" aria-hidden="true">
                        <Icon name={kind === 'IMAGE' ? 'image' : 'file'} size={22} />
                      </span>
                    )}
                    <div className="cu-chat-staged-text">
                      <strong>{file.name}</strong>
                      <span>
                        {kind === 'IMAGE' ? 'Photo' : isVideo ? 'Video' : 'File'} · {formatFileSize(file.size)}
                        {viewOnce ? ' · View once' : ''}
                      </span>
                    </div>
                    {canViewOnce && onToggleStagedViewOnce && (
                      <button
                        type="button"
                        className={viewOnce ? 'cu-chat-staged-viewonce active' : 'cu-chat-staged-viewonce'}
                        aria-label={viewOnce ? `Disable view once for ${file.name}` : `Send ${file.name} as view once`}
                        aria-pressed={Boolean(viewOnce)}
                        title={viewOnce ? 'View once enabled' : 'Send as view once'}
                        disabled={sending}
                        onClick={() => onToggleStagedViewOnce(id)}
                      >
                        1
                      </button>
                    )}
                    <button
                      type="button"
                      className="cu-icon-btn"
                      aria-label={`Remove ${file.name}`}
                      disabled={sending}
                      onClick={() => onUnstageAttachment?.(id)}
                    >
                      <Icon name="close" size={20} />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
          {slowModeSeconds > 0 && (remainingCooldownSeconds > 0 || queuedMessages.length > 0) && (
            <div className="cu-chat-slowmode-bar" role="status" aria-live="polite">
              <Icon name="info" size={16} />
              <span>
                Slow mode ({slowModeSeconds >= 60 ? `${Math.round(slowModeSeconds / 60)}m` : `${slowModeSeconds}s`}):{' '}
                {remainingCooldownSeconds > 0
                  ? `next slot in ${remainingCooldownSeconds}s · messages stack (${queuedMessages.length}/10)`
                  : `${queuedMessages.length} stacked · releasing…`}
              </span>
            </div>
          )}
          {queuedMessages.length > 0 && (
            <div className="cu-chat-queue-tray" aria-label="Queued slow-mode messages">
              <div className="cu-chat-queue-head">
                <strong>Queued stack ({queuedMessages.length}/10)</strong>
                <span>Releasing 1 by 1 automatically</span>
              </div>
              <ul className="cu-chat-queue-list">
                {queuedMessages.map((item) => {
                  const secLeft = resolvedQueueClockMs > 0
                    ? Math.max(0, Math.ceil((Date.parse(item.scheduledReleaseAt) - resolvedQueueClockMs) / 1000))
                    : 0;
                  const label = item.attachmentViewOnce
                    ? item.attachmentKind === 'IMAGE'
                      ? 'One-time photo'
                      : 'One-time video'
                    : item.body?.trim() ||
                      (item.attachmentKind === 'IMAGE'
                        ? 'Photo'
                        : item.attachmentKind === 'VOICE'
                          ? 'Voice message'
                          : item.attachmentFileName ?? 'Attachment');
                  return (
                    <li key={item.queueId} className="cu-chat-queue-item">
                      <span className="cu-chat-queue-pos">#{item.position}</span>
                      <span className="cu-chat-queue-body">{label}</span>
                      <span className="cu-chat-queue-eta">{secLeft > 0 ? `in ${secLeft}s` : 'releasing…'}</span>
                      {onCancelQueued && (
                        <button
                          type="button"
                          className="cu-icon-btn"
                          aria-label="Cancel queued message"
                          onClick={() => onCancelQueued(item.queueId)}
                        >
                          <Icon name="close" size={16} />
                        </button>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
          {editingMessage ? (
            <div className="cu-chat-reply cu-chat-editing-banner">
              <Icon name="edit" size={20} />
              <div className="cu-chat-reply-text">
                <strong>Editing message</strong>
                <span>{editingMessage.body}</span>
              </div>
              <button type="button" className="cu-icon-btn" aria-label="Cancel edit" onClick={() => onEdit?.(null)}>
                <Icon name="close" size={20} />
              </button>
            </div>
          ) : (
            replyingTo && (
              <div className={`cu-chat-reply cu-name-${colourIndex(replyingTo.senderId ?? '')}`}>
                <Icon name="reply" size={22} />
                <div className="cu-chat-reply-text">
                  <strong>Reply to {senderLabel(replyingTo, namesById, currentUserId)}</strong>
                  <span>{messagePreviewText(replyingTo)}</span>
                </div>
                <button type="button" className="cu-icon-btn" aria-label="Cancel reply" onClick={() => onReply?.(null)}>
                  <Icon name="close" size={20} />
                </button>
              </div>
            )
          )}
          {voice && recording ? (
            <VoiceComposer voice={voice} />
          ) : (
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
                  placeholder={hasStaged ? 'Add a caption…' : 'Message'}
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
                    items={attachItems.map((item) => {
                      if (item.id === 'chat-media' && onPickAttachment && !item.onSelect) {
                        return { ...item, onSelect: () => onPickAttachment('MEDIA') };
                      }
                      if (item.id === 'chat-photo' && onPickAttachment && !item.onSelect) {
                        return { ...item, onSelect: () => onPickAttachment('IMAGE') };
                      }
                      if (item.id === 'chat-video' && onPickAttachment && !item.onSelect) {
                        return { ...item, onSelect: () => onPickAttachment('VIDEO') };
                      }
                      if (item.id === 'file' && onPickAttachment && !item.onSelect) {
                        return { ...item, onSelect: () => onPickAttachment('FILE') };
                      }
                      return item;
                    })}
                    onClose={() => setMenu(null)}
                  />
                )}
                {menu === 'emoji' && <EmojiPicker onPick={insertEmoji} onClose={() => setMenu(null)} />}
              </div>
              {draft.trim() || hasStaged || editingMessage || !voice || !canSendVoice ? (
                <button
                  type="submit"
                  className="cu-chat-send"
                  aria-label={
                    editingMessage
                      ? 'Save edit'
                      : slowModeSeconds > 0 && remainingCooldownSeconds > 0
                        ? 'Stack message in queue'
                        : 'Send message'
                  }
                  aria-busy={sending}
                  disabled={!canSend || sending}
                >
                  <Icon name={editingMessage ? 'check' : 'send'} size={26} />
                </button>
              ) : (
                <button
                  type="button"
                  className="cu-chat-send"
                  aria-label="Record a voice message"
                  title="Record a voice message"
                  disabled={sending}
                  onClick={voice.onStart}
                >
                  <Icon name="mic" size={26} />
                </button>
              )}
            </div>
          )}
        </form>
      ) : (
        <p className="cu-chat-readonly">
          {readOnlyReason?.trim() ||
            (!rules.chatEnabled
              ? 'Sending messages is turned off for your region or organization. You can still read the chat.'
              : 'Direct messages are turned off for your region or organization. You can still read the chat.')}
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
  /** Called with the newest message whenever it changes, for the group list. */
  onLastMessage?: (message: ChatMessageDto) => void;
  /** Called with the members who are writing or recording now. */
  onTypingChange?: (typers: readonly TypingParticipant[]) => void;
  attachItems?: readonly MenuItem[];
  searchOpen?: boolean;
  onCloseSearch?: () => void;
  createPollOpen?: boolean;
  onCloseCreatePoll?: () => void;
  canPin?: boolean;
  canModerateDelete?: boolean;
  canSendVoice?: boolean;
  conversationKind?: 'GROUP' | 'DIRECT';
  readOnlyReason?: string | null;
  emptyDescription?: string;
  /** Notified when the backend refuses a write with 403 (e.g. a peer just blocked or DMs toggled off). */
  onWriteForbidden?: () => void;
  /** Opens the group's Map tab (the location card). */
  onOpenLocation?: () => void;
  /** Increment to silently pull new messages (e.g. right after sharing a location from a modal). */
  refreshSignal?: number;
  /** Opens an event's page (the event card). */
  onOpenEvent?: (eventId: string) => void;
  /** Calls the other person of a personal chat again (the call bubble). */
  onCall?: (video: boolean) => void;
}

const PAGE_SIZE = 50;
/** What is shown as a photo; other pictures go as files. */
const PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
const MAX_STAGED = 10;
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
  createPollOpen = false,
  onCloseCreatePoll,
  canPin = false,
  canModerateDelete = false,
  canSendVoice = true,
  conversationKind = 'GROUP',
  readOnlyReason = null,
  emptyDescription,
  onWriteForbidden,
  onOpenLocation,
  refreshSignal = 0,
  onOpenEvent,
  onCall,
}: GroupChatPanelProps) {
  const { authorizedFetch, apiBaseUrl, accessToken, user } = useAuth();
  const e2ee = useE2ee();
  const getSocketUrl = useChatSocketUrl();
  const client = useMemo(() => createChatClient(authorizedFetch, apiBaseUrl), [authorizedFetch, apiBaseUrl]);
  const currentUserId = user?.id ?? null;

  const [messages, setMessages] = useState<ChatMessageDto[]>([]);
  const [decryptedById, setDecryptedById] = useState<Record<string, DecryptedMessagePayload | 'failed'>>({});
  const decryptingRef = useRef(new Set<string>());
  const e2eeEngineRef = useRef(e2ee.engine);
  useEffect(() => {
    e2eeEngineRef.current = e2ee.engine;
  }, [e2ee.engine]);
  const [hasMore, setHasMore] = useState(false);
  const [nextBefore, setNextBefore] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [rules, setRules] = useState<EffectiveChatRulesDto>(DEFAULT_CHAT_RULES);
  const [chatAccess, setChatAccess] = useState<ChatAccessDto | null>(null);
  const [queuedMessages, setQueuedMessages] = useState<SlowModeQueueDto[]>([]);
  const [queueClockMs, setQueueClockMs] = useState(() => Date.now());
  const [paymentRule, setPaymentRule] = useState<PaymentRuleState>(null);
  const [status, setStatus] = useState<ChatSocketStatus>('connecting');
  const draftKey = `${currentUserId}:${groupId}`;
  const [draft, setDraftState] = useState(() => drafts.get(draftKey) ?? '');
  const [scrolledUp, setScrolledUp] = useState(false);
  const [foundId, setFoundId] = useState<string | null>(null);
  const [replyingTo, setReplyingTo] = useState<ChatMessageDto | null>(null);
  const [editingMessage, setEditingMessage] = useState<ChatMessageDto | null>(null);
  const [forwardTarget, setForwardTarget] = useState<ChatMessageDto | null>(null);
  const [pinnedList, setPinnedList] = useState<ChatMessageDto[]>([]);
  const [pinTarget, setPinTarget] = useState<ChatMessageDto | null>(null);
  const [pinnedListOpen, setPinnedListOpen] = useState(false);
  const [pinClock, setPinClock] = useState(() => Date.now());
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [staged, setStaged] = useState<readonly StagedAttachment[]>([]);
  const [confirmDelete, setConfirmDelete] = useState<ChatMessageDto | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);

  const photoInputRef = useRef<HTMLInputElement | null>(null);
  const mediaInputRef = useRef<HTMLInputElement | null>(null);
  const videoInputRef = useRef<HTMLInputElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const previewUrlsRef = useRef(new Set<string>());
  /** The preview picture of each staged video, by its ID above the composer. */
  const videoFramesRef = useRef(new Map<string, Promise<Blob | null>>());

  useEffect(() => {
    const urls = previewUrlsRef.current;
    return () => urls.forEach((url) => URL.revokeObjectURL(url));
  }, []);

  function unstage({ id, previewUrl }: Pick<StagedAttachment, 'id' | 'previewUrl'>) {
    if (previewUrl) {
      URL.revokeObjectURL(previewUrl);
      previewUrlsRef.current.delete(previewUrl);
    }
    videoFramesRef.current.delete(id);
    setStaged((previous) => previous.filter((item) => item.id !== id));
  }

  function stageFiles(chosen: readonly { kind: ChatAttachmentKind; file: File }[]) {
    const usable = chosen.filter(({ file }) => file.size > 0);
    const room = usable.slice(0, Math.max(0, MAX_STAGED - staged.length));
    setSendError(
      usable.length < chosen.length
        ? 'Empty files cannot be sent.'
        : room.length < usable.length
          ? `You can send up to ${MAX_STAGED} files at a time.`
          : null,
    );
    const added = room.map(({ kind, file }) => {
      const previewUrl = kind === 'IMAGE' ? URL.createObjectURL(file) : null;
      if (previewUrl) previewUrlsRef.current.add(previewUrl);
      return { id: crypto.randomUUID(), file, kind, previewUrl };
    });
    if (added.length > 0) setStaged((previous) => [...previous, ...added]);
    for (const { id, file, kind } of added) {
      if (!videoMimeType({ kind, contentType: file.type, fileName: file.name })) continue;
      const frame = captureVideoFrame(file);
      videoFramesRef.current.set(id, frame);
      void frame.then((picture) => {
        if (!picture || !videoFramesRef.current.has(id)) return;
        const previewUrl = URL.createObjectURL(picture);
        previewUrlsRef.current.add(previewUrl);
        setStaged((previous) => previous.map((item) => (item.id === id ? { ...item, previewUrl } : item)));
      });
    }
  }

  function stageMediaFiles(files: readonly File[]) {
    const chosen: { kind: ChatAttachmentKind; file: File }[] = [];
    let unsupported = false;
    for (const file of files) {
      if (PHOTO_TYPES.includes(file.type)) {
        chosen.push({ kind: 'IMAGE', file });
      } else if (videoMimeType({ kind: 'FILE', contentType: file.type, fileName: file.name })) {
        chosen.push({ kind: 'FILE', file });
      } else {
        unsupported = true;
      }
    }
    if (chosen.length > 0) stageFiles(chosen);
    if (unsupported) {
      setSendError('Only JPEG, PNG, WebP, GIF photos and MP4 or WebM videos can be sent with Photo / video.');
    }
  }

  const [reads, setReads] = useState<ReadPositions>(NO_READS);
  const [typingMembers, setTypingMembers] = useState<readonly { userId: string; activity: ChatTypingActivity }[]>([]);
  const draftRef = useRef(draft);

  useEffect(() => {
    draftRef.current = draft;
  }, [draft]);

  const logRef = useRef<HTMLDivElement | null>(null);
  const stickToBottomRef = useRef(true);
  const scrollTopRef = useRef(0);
  const pendingJumpRef = useRef<string | null>(null);
  const lastMarkedRef = useRef<string | null>(null);
  const pendingSendRef = useRef<{ body: string; replyToId?: string; clientMessageId: string } | null>(null);
  const rulesRequestRef = useRef(0);
  const currentUserIdRef = useRef(currentUserId);
  const onUnreadChangeRef = useRef(onUnreadChange);
  const onLastMessageRef = useRef(onLastMessage);
  const onTypingChangeRef = useRef(onTypingChange);
  const socketRef = useRef<ChatSocket | null>(null);

  useEffect(() => {
    currentUserIdRef.current = currentUserId;
    onUnreadChangeRef.current = onUnreadChange;
    onLastMessageRef.current = onLastMessage;
    onTypingChangeRef.current = onTypingChange;
  }, [currentUserId, onUnreadChange, onLastMessage, onTypingChange]);

  const setDraft = useCallback(
    (text: string) => {
      if (text) drafts.set(draftKey, text);
      else drafts.delete(draftKey);
      setDraftState(text);
    },
    [draftKey],
  );

  const renderedMessages = useMemo<ChatMessageDto[]>(() => {
    return messages.map((message) => {
      if (message.deleted || message.e2eeVersion !== 1) return message;
      const dec = decryptedById[message.messageId];
      if (!dec) {
        return { ...message, body: 'Decrypting message…' };
      }
      if (dec === 'failed') {
        return {
          ...message,
          body: 'Encrypted message — restore your recovery passphrase in Settings to read.',
          e2eeUndecryptable: true,
        };
      }
      const nextAttachment =
        message.attachment && dec.attachment
          ? {
              ...message.attachment,
              fileName: dec.attachment.originalFileName || message.attachment.fileName,
              contentType: dec.attachment.originalContentType || message.attachment.contentType,
              sizeBytes: dec.attachment.originalSizeBytes || message.attachment.sizeBytes,
              durationMs: dec.attachment.durationMs ?? message.attachment.durationMs,
              e2eeKeyB64: dec.attachment.keyB64,
              e2eeIvB64: dec.attachment.ivB64,
              e2eeSha256B64: dec.attachment.sha256B64,
              e2eeThumbIvB64: dec.attachment.thumbIvB64 ?? null,
            }
          : message.attachment;
      return {
        ...message,
        body: dec.text ?? null,
        attachment: nextAttachment,
      };
    });
  }, [messages, decryptedById]);

  // Decrypt any loaded or live E2EE messages using this device's MLS state (cached in IndexedDB).
  useEffect(() => {
    const engine = e2ee.engine;
    if (!e2ee.ready || !engine) return;
    let cancelled = false;
    for (const message of messages) {
      if (message.deleted || message.e2eeVersion !== 1 || !message.e2eeCiphertext) continue;
      if (decryptedById[message.messageId] || decryptingRef.current.has(message.messageId)) continue;
      decryptingRef.current.add(message.messageId);
      void engine
        .decryptPayload(groupId, message.messageId, message.e2eeCiphertext)
        .then((payload) => {
          if (cancelled) return;
          setDecryptedById((prev) => ({
            ...prev,
            [message.messageId]: payload ?? 'failed',
          }));
        })
        .catch(() => {
          if (cancelled) return;
          setDecryptedById((prev) => ({ ...prev, [message.messageId]: 'failed' }));
        })
        .finally(() => {
          decryptingRef.current.delete(message.messageId);
        });
    }
    return () => {
      cancelled = true;
    };
  }, [messages, decryptedById, e2ee.ready, e2ee.engine, groupId]);

  const lastMessage = renderedMessages[renderedMessages.length - 1];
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
  const { expenses, refresh: refreshExpenses } = useGroupExpenses(
    authorizedFetch,
    groupId,
    isFlagOn('FEATURE_EXPENSE_CARDS') && messages.some(({ type }) => type === 'EXPENSE'),
  );
  const { payments, refresh: refreshPayments } = useGroupPayments(
    authorizedFetch,
    groupId,
    isFlagOn('FEATURE_PAYMENT_CARDS') && messages.some(({ type }) => type === 'PAYMENT'),
  );
  const {
    events,
    refresh: refreshEvents,
    client: eventsClient,
  } = useChatEvents(
    authorizedFetch,
    apiBaseUrl,
    groupId,
    isFlagOn('FEATURE_EVENT_CARDS') && messages.some(({ type }) => type === 'EVENT'),
  );
  /** Loads again what the cards of one type show; without a type, of all. */
  const refreshCards = useCallback(
    (type?: ChatMessageType) => {
      if (!type || type === 'EXPENSE') refreshExpenses();
      if (!type || type === 'PAYMENT') refreshPayments();
      if (!type || type === 'EVENT') refreshEvents();
    },
    [refreshExpenses, refreshPayments, refreshEvents],
  );
  const [openExpenseId, setOpenExpenseId] = useState<string | null>(null);
  const [payingExpense, setPayingExpense] = useState(false);
  const openExpense = openExpenseId ? expenses?.byId.get(openExpenseId) : undefined;
  const expensesClient = useMemo(() => createExpensesClient(authorizedFetch, groupId), [authorizedFetch, groupId]);
  const expenseChanged = () => {
    refreshCards('EXPENSE');
    refreshCards('PAYMENT');
  };
  const expenseActions = useExpenseActions({
    client: expensesClient,
    members,
    user,
    memberName: (senderId) => senderLabel({ senderId }, namesById, currentUserId),
    onChanged: expenseChanged,
    onDeleted: () => setOpenExpenseId(null),
  });
  const cardHost: CardHost = {
    currentUserId,
    memberName: (senderId) => senderLabel({ senderId }, namesById, currentUserId),
    authorizedFetch,
    apiBaseUrl,
    accessToken,
    expenses,
    paymentRule,
    onPayExpense: isFlagOn('FEATURE_SHARE_PAYMENTS')
      ? (expenseId) => {
          setPayingExpense(true);
          setOpenExpenseId(expenseId);
        }
      : undefined,
    onOpenExpense: isFlagOn('FEATURE_SPLIT_REQUESTS')
      ? (expenseId) => {
          setPayingExpense(false);
          setOpenExpenseId(expenseId);
        }
      : undefined,
    onOpenLocation,
    events,
    onAnswerEvent: async (eventId, response) => {
      await eventsClient.answer(eventId, response);
      refreshEvents();
    },
    onOpenEvent,
    payments,
    onCall,
    onViewOnceOpened: (messageId) => {
      setMessages((previous) => applyViewOnceOpened(previous, messageId));
    },
  };

  useEffect(() => {
    const typers: TypingParticipant[] = typingMembers.map(({ userId, activity }) => ({
      name: namesById.get(userId) ?? 'Someone',
      activity,
    }));
    onTypingChangeRef.current?.(typers);
    emitGroupListEvent({ type: 'typing', groupId, typers });
  }, [typingMembers, namesById, groupId]);

  useEffect(
    () => () => {
      onTypingChangeRef.current?.([]);
      emitGroupListEvent({ type: 'typing', groupId, typers: [] });
    },
    [groupId],
  );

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

  const refreshChatAccess = useCallback(async () => {
    if (typeof client.getChatAccess !== 'function') return;
    try {
      const access = await client.getChatAccess(groupId);
      setChatAccess(access);
      setQueuedMessages(access.queuedMessages ?? []);
      setQueueClockMs(Date.now());
    } catch {
      // Ignore if offline or stubbed in unit tests.
    }
  }, [client, groupId]);

  useEffect(() => {
    if (queuedMessages.length === 0 && !chatAccess?.nextAllowedAt) return;
    const timer = window.setInterval(() => setQueueClockMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [queuedMessages.length, chatAccess?.nextAllowedAt]);

  // The newest page and the rules that apply to this user; again after a reconnect.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      try {
        const [history, pinned] = await Promise.all([
          client.listMessages(groupId, { limit: PAGE_SIZE }),
          isFlagOn('FEATURE_PIN_MESSAGE') ? client.listPinned(groupId).catch(() => []) : Promise.resolve([]),
          refreshRules(),
          refreshChatAccess(),
        ]);
        if (cancelled) return;
        setMessages((previous) => mergeMessages(previous, history.items));
        setPinnedList(pinned);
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

  // Silently merge newest messages when triggered externally (e.g. right after sending a location card).
  useEffect(() => {
    if (!refreshSignal) return;
    let cancelled = false;
    const pull = () => {
      client
        .listMessages(groupId, { limit: PAGE_SIZE })
        .then((history) => {
          if (cancelled) return;
          stickToBottomRef.current = true;
          setMessages((previous) => mergeMessages(previous, history.items));
          setLoadError(null);
        })
        .catch(() => undefined);
    };
    pull();
    const followUp = setTimeout(pull, 650);
    return () => {
      cancelled = true;
      clearTimeout(followUp);
    };
  }, [client, groupId, refreshSignal]);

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
      setTypingMembers((members) =>
        members.some((item) => item.userId === userId) ? members.filter((item) => item.userId !== userId) : members,
      );
    };
    const socket = new ChatSocket({
      groupId,
      getUrl: getSocketUrl,
      onEvent: ({ type, message }) => {
        setMessages((previous) => mergeMessages(previous, [keepOwnVotes(previous, message)]));
        if (type === 'MESSAGE_PINNED') {
          setPinnedList((previous) => {
            const without = previous.filter((item) => item.messageId !== message.messageId);
            return [message, ...without];
          });
        } else if (type === 'MESSAGE_UNPINNED' || type === 'DELETED') {
          setPinnedList((previous) => previous.filter((item) => item.messageId !== message.messageId));
        } else if (type === 'MESSAGE_EDITED') {
          setPinnedList((previous) =>
            previous.map((item) => (item.messageId === message.messageId ? message : item)),
          );
        }
        // A new expense or payment also changes what is left on the other expenses.
        if (message.type === 'EXPENSE' || message.type === 'EVENT') refreshCards(message.type);
        if (message.type === 'PAYMENT') {
          refreshCards('PAYMENT');
          refreshCards('EXPENSE');
        }
        // Whoever writes has read what came before.
        if (type === 'MESSAGE' && message.senderId) {
          const { senderId, createdAt } = message;
          stopTyping(senderId);
          setReads((previous) => advanceRead(previous, senderId, createdAt));
        }
      },
      onRead: ({ userId, lastReadAt }) => setReads((previous) => advanceRead(previous, userId, lastReadAt)),
      onTyping: ({ userId, activity, active }) => {
        if (active === false) {
          stopTyping(userId);
          return;
        }
        const resolvedActivity: ChatTypingActivity = activity ?? 'typing';
        clearTimeout(typingTimers.get(userId));
        typingTimers.set(userId, setTimeout(() => stopTyping(userId), TYPING_SHOWN_MS));
        setTypingMembers((members) => {
          const existing = members.find((item) => item.userId === userId);
          if (existing && existing.activity === resolvedActivity) return members;
          return existing
            ? members.map((item) => (item.userId === userId ? { userId, activity: resolvedActivity } : item))
            : [...members, { userId, activity: resolvedActivity }];
        });
      },
      onReaction: (event) => setMessages((previous) => applyReaction(previous, event)),
      onPollUpdated: (event) => setMessages((previous) => applyPollUpdate(previous, event, currentUserIdRef.current)),
      onCardsChanged: ({ cardType }) => refreshCards(cardType),
      onQueueUpdated: () => {
        void refreshChatAccess();
      },
      onViewOnceOpened: ({ messageId }) => {
        setMessages((previous) => applyViewOnceOpened(previous, messageId));
      },
      onE2eeEvent: () => {
        void e2eeEngineRef.current?.syncGroup(groupId).catch(() => undefined);
      },
      onStatus: setStatus,
      onServerError: (message) => setLoadError(message),
      onResubscribed: () => {
        setReloadNonce((n) => n + 1);
        refreshCards();
      },
    });
    socketRef.current = socket;
    socket.start();
    return () => {
      socketRef.current = null;
      socket.stop();
      typingTimers.forEach((timer) => clearTimeout(timer));
      setTypingMembers([]);
    };
  }, [groupId, getSocketUrl, refreshCards]);

  // Keep the view at the newest message unless the user scrolled up to read; mark it read.
  useEffect(() => {
    const log = logRef.current;
    if (log && stickToBottomRef.current) log.scrollTop = log.scrollHeight;
    if (!loading) markRead(messages);
  }, [messages, loading, markRead]);

  // The list also changes height on its own: cards and photos load late, the composer grows, the
  // typing bubble comes and goes. Someone reading older messages is not moved.
  useEffect(() => {
    const log = logRef.current;
    const list = log?.querySelector('.cu-chat-list');
    if (!log || !list || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      if (stickToBottomRef.current) log.scrollTop = log.scrollHeight;
    });
    observer.observe(log);
    observer.observe(list);
    return () => observer.disconnect();
  }, []);
  useLayoutEffect(() => {
    const log = logRef.current;
    if (log && stickToBottomRef.current) log.scrollTop = log.scrollHeight;
  }, [typingMembers]);

  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible') markRead(messages);
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [messages, markRead]);

  // Decides whether the expense cards offer Pay; again when the user comes back to the chat.
  useEffect(() => {
    if (!isFlagOn('FEATURE_EXPENSE_CARDS')) return;
    let latest = 0;
    let cancelled = false;
    const payments = createPaymentsClient(authorizedFetch, apiBaseUrl);
    const load = () => {
      const request = ++latest;
      payments
        .getEffectiveRule()
        .catch((): PaymentRuleState => 'unavailable')
        .then((rule) => {
          if (!cancelled && request === latest) setPaymentRule(rule);
        });
    };
    load();
    window.addEventListener('focus', load);
    return () => {
      cancelled = true;
      window.removeEventListener('focus', load);
    };
  }, [authorizedFetch, apiBaseUrl]);

  // Coming back to the chat picks up a rule changed meanwhile.
  useEffect(() => {
    const onFocus = () => {
      void refreshRules();
      refreshCards();
    };
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [refreshRules, refreshCards]);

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

  async function sendVoice({ file, durationMs }: VoiceClip, clientMessageId: string) {
    try {
      const useE2ee = e2ee.enabled && e2ee.engine !== null;
      if (useE2ee && (!e2ee.ready || !e2ee.engine)) {
        throw new Error('End-to-end encryption is still initializing. Please try again in a moment.');
      }
      let att: {
        attachmentId: string;
        kind: ChatAttachmentKind;
        fileName: string;
        contentType: string;
        sizeBytes: number;
        durationMs: number;
      };
      let e2eePayload: DecryptedMessagePayload | null = null;
      let e2eeEnvelope: { e2eeVersion: 1; e2eeEpoch: number; e2eeCiphertext: string; e2eeSenderDeviceId: string } | undefined;

      if (useE2ee && e2ee.engine) {
        const encryptedMedia = await encryptMediaBytes(await file.arrayBuffer());
        const uploaded = await client.uploadAttachment(
          groupId,
          new Blob([encryptedMedia.ciphertext], { type: 'application/octet-stream' }),
          'VOICE',
          false,
          true,
        );
        att = {
          attachmentId: uploaded.attachmentId,
          kind: uploaded.kind,
          fileName: 'encrypted.bin',
          contentType: 'application/octet-stream',
          sizeBytes: uploaded.sizeBytes,
          durationMs,
        };
        e2eePayload = {
          replyToId: replyingTo?.messageId ?? null,
          attachment: {
            attachmentId: uploaded.attachmentId,
            kind: 'VOICE',
            originalFileName: file.name || 'voice-message.webm',
            originalContentType: file.type || 'audio/webm',
            originalSizeBytes: file.size,
            keyB64: encryptedMedia.keyB64,
            ivB64: encryptedMedia.ivB64,
            sha256B64: encryptedMedia.sha256B64,
            durationMs,
          },
        };
        e2eeEnvelope = await e2ee.engine.encryptPayload(groupId, e2eePayload);
      } else {
        const uploaded = await client.uploadAttachment(groupId, file, 'VOICE');
        att = {
          attachmentId: uploaded.attachmentId,
          kind: uploaded.kind,
          fileName: uploaded.fileName,
          contentType: uploaded.contentType,
          sizeBytes: uploaded.sizeBytes,
          durationMs,
        };
      }
      if (shouldStackInSlowMode && typeof client.enqueueMessage === 'function') {
        const queued = await client.enqueueMessage(groupId, '', replyingTo?.messageId, att, e2eeEnvelope);
        setQueuedMessages((previous) => [...previous, queued]);
        setReplyingTo(null);
        void refreshChatAccess();
        return;
      }
      let sent: ChatMessageDto;
      try {
        sent = await client.sendMessage(groupId, '', clientMessageId, replyingTo?.messageId, att, e2eeEnvelope);
      } catch (innerErr) {
        if (
          innerErr instanceof ChatApiError &&
          innerErr.status === 429 &&
          innerErr.message.startsWith('Slow mode') &&
          typeof client.enqueueMessage === 'function'
        ) {
          const queued = await client.enqueueMessage(groupId, '', replyingTo?.messageId, att, e2eeEnvelope);
          setQueuedMessages((previous) => [...previous, queued]);
          setReplyingTo(null);
          void refreshChatAccess();
          return;
        }
        throw innerErr;
      }
      if (e2eePayload && e2ee.engine) {
        await e2ee.engine.cacheOwnSentPayload(sent.messageId, e2eePayload);
        setDecryptedById((prev) => ({ ...prev, [sent.messageId]: e2eePayload! }));
      }
      stickToBottomRef.current = true;
      setMessages((previous) => mergeMessages(previous, [sent]));
      setReplyingTo(null);
      markSlowModeCooldownLocal();
    } catch (err) {
      if (err instanceof ChatApiError && err.status === 403) {
        await refreshRules();
        await refreshChatAccess();
        onWriteForbidden?.();
      }
      throw err;
    }
  }

  async function cancelQueued(queueId: string) {
    try {
      const updated = await client.cancelQueuedMessage(groupId, queueId);
      setQueuedMessages(updated);
      void refreshChatAccess();
    } catch (err) {
      setSendError(err instanceof Error ? err.message : 'Unable to cancel queued message.');
    }
  }

  function markSlowModeCooldownLocal() {
    if (!chatAccess || chatAccess.isOwner || chatAccess.slowModeSeconds <= 0) return;
    const nextIso = new Date(Date.now() + chatAccess.slowModeSeconds * 1000).toISOString();
    setChatAccess((prev) => (prev ? { ...prev, nextAllowedAt: nextIso, remainingSeconds: prev.slowModeSeconds } : prev));
    setQueueClockMs(Date.now());
  }

  const remainingCooldownSeconds = useMemo(() => {
    if (!chatAccess || chatAccess.isOwner || chatAccess.slowModeSeconds <= 0 || !chatAccess.nextAllowedAt) {
      return 0;
    }
    const diffMs = Date.parse(chatAccess.nextAllowedAt) - queueClockMs;
    return diffMs > 0 ? Math.ceil(diffMs / 1000) : 0;
  }, [chatAccess, queueClockMs]);

  const shouldStackInSlowMode =
    conversationKind !== 'DIRECT' &&
    Boolean(
      chatAccess &&
        !chatAccess.isOwner &&
        chatAccess.slowModeSeconds > 0 &&
        (remainingCooldownSeconds > 0 || queuedMessages.length > 0),
    );

  async function send() {
    const check = checkDraft(draft, rules.maxMessageLength);
    if (sending) return;
    if (editingMessage) {
      if (!check.ok) return;
      setSending(true);
      setSendError(null);
      try {
        let edited: ChatMessageDto;
        if (e2ee.enabled && e2ee.engine && (editingMessage.e2eeVersion === 1 || e2ee.ready)) {
          const payload: DecryptedMessagePayload = { text: check.body };
          const envelope = await e2ee.engine.encryptPayload(groupId, payload);
          edited = await client.editMessage(groupId, editingMessage.messageId, null, envelope);
          await e2ee.engine.cacheOwnSentPayload(edited.messageId, payload);
          setDecryptedById((prev) => ({ ...prev, [edited.messageId]: payload }));
        } else {
          edited = await client.editMessage(groupId, editingMessage.messageId, check.body);
        }
        setMessages((previous) => mergeMessages(previous, [edited]));
        setPinnedList((previous) =>
          previous.map((item) => (item.messageId === edited.messageId ? edited : item)),
        );
        setEditingMessage(null);
        setDraft('');
      } catch (err) {
        setSendError(err instanceof Error ? err.message : 'Unable to edit the message.');
        if (err instanceof ChatApiError && err.status === 403) {
          await refreshRules();
          onWriteForbidden?.();
        }
      } finally {
        setSending(false);
      }
      return;
    }
    if (staged.length > 0) {
      if (!check.ok && check.error !== null) return;
      const useE2ee = e2ee.enabled && e2ee.engine !== null;
      if (useE2ee && !e2ee.ready) {
        setSendError('End-to-end encryption is still initializing. Please try again in a moment.');
        return;
      }
      // The caption and the reply go with the first one. What fails stays above the composer.
      let caption = check.ok ? check.body : '';
      let replyToId = replyingTo?.messageId;
      setSending(true);
      setSendError(null);
      try {
        let stackedActive = shouldStackInSlowMode;
        for (const item of staged) {
          let att: {
            attachmentId: string;
            kind: ChatAttachmentKind;
            fileName: string;
            contentType: string;
            sizeBytes: number;
            viewOnce?: boolean;
          };
          let e2eePayload: DecryptedMessagePayload | null = null;
          let e2eeEnvelope: { e2eeVersion: 1; e2eeEpoch: number; e2eeCiphertext: string; e2eeSenderDeviceId: string } | undefined;

          if (useE2ee && e2ee.engine) {
            const encryptedMedia = await encryptMediaBytes(await item.file.arrayBuffer());
            const uploaded = await client.uploadAttachment(
              groupId,
              new Blob([encryptedMedia.ciphertext], { type: 'application/octet-stream' }),
              item.kind,
              item.viewOnce,
              true,
            );
            let thumbIvB64: string | null = null;
            if (!item.viewOnce) {
              const rawThumb =
                item.kind === 'IMAGE'
                  ? await createPhotoThumbnailBlob(item.file)
                  : await videoFramesRef.current.get(item.id);
              if (rawThumb) {
                const encThumb = await encryptThumbnailBytes(await rawThumb.arrayBuffer(), encryptedMedia.keyB64);
                await client
                  .uploadVideoPreview(
                    uploaded.attachmentId,
                    new Blob([encThumb.ciphertext], { type: 'application/octet-stream' }),
                  )
                  .then(() => {
                    thumbIvB64 = encThumb.thumbIvB64;
                  })
                  .catch(() => undefined);
              }
            }
            const metaForMls: EncryptedAttachmentMeta = {
              attachmentId: uploaded.attachmentId,
              kind: uploaded.kind,
              originalFileName: item.file.name || (item.kind === 'IMAGE' ? 'photo.jpg' : 'file'),
              originalContentType: item.file.type || 'application/octet-stream',
              originalSizeBytes: item.file.size,
              keyB64: encryptedMedia.keyB64,
              ivB64: encryptedMedia.ivB64,
              sha256B64: encryptedMedia.sha256B64,
              thumbIvB64,
              viewOnce: Boolean(item.viewOnce),
            };
            e2eePayload = {
              text: caption || null,
              replyToId: replyToId ?? null,
              attachment: metaForMls,
            };
            e2eeEnvelope = await e2ee.engine.encryptPayload(groupId, e2eePayload);
            att = {
              attachmentId: uploaded.attachmentId,
              kind: uploaded.kind,
              fileName: 'encrypted.bin',
              contentType: 'application/octet-stream',
              sizeBytes: uploaded.sizeBytes,
              ...(item.viewOnce ? { viewOnce: true } : {}),
            };
          } else {
            const uploaded = await client.uploadAttachment(groupId, item.file, item.kind, item.viewOnce);
            const picture = item.viewOnce ? null : await videoFramesRef.current.get(item.id);
            if (picture) await client.uploadVideoPreview(uploaded.attachmentId, picture).catch(() => undefined);
            att = {
              attachmentId: uploaded.attachmentId,
              kind: uploaded.kind,
              fileName: uploaded.fileName,
              contentType: uploaded.contentType,
              sizeBytes: uploaded.sizeBytes,
              ...(item.viewOnce ? { viewOnce: true } : {}),
            };
          }
          if (stackedActive && typeof client.enqueueMessage === 'function') {
            const queued = await client.enqueueMessage(groupId, e2eeEnvelope ? '' : caption, replyToId, att, e2eeEnvelope);
            setQueuedMessages((previous) => [...previous, queued]);
            void refreshChatAccess();
          } else {
            try {
              const sent = await client.sendMessage(
                groupId,
                e2eeEnvelope ? '' : caption,
                crypto.randomUUID(),
                replyToId,
                att,
                e2eeEnvelope,
              );
              if (e2eePayload && e2ee.engine) {
                await e2ee.engine.cacheOwnSentPayload(sent.messageId, e2eePayload);
                setDecryptedById((prev) => ({ ...prev, [sent.messageId]: e2eePayload! }));
              }
              stickToBottomRef.current = true;
              setMessages((previous) => mergeMessages(previous, [sent]));
              markSlowModeCooldownLocal();
              if (chatAccess && !chatAccess.isOwner && chatAccess.slowModeSeconds > 0) {
                stackedActive = true;
              }
            } catch (innerErr) {
              if (
                innerErr instanceof ChatApiError &&
                innerErr.status === 429 &&
                innerErr.message.startsWith('Slow mode') &&
                typeof client.enqueueMessage === 'function'
              ) {
                const queued = await client.enqueueMessage(groupId, e2eeEnvelope ? '' : caption, replyToId, att, e2eeEnvelope);
                setQueuedMessages((previous) => [...previous, queued]);
                stackedActive = true;
                void refreshChatAccess();
              } else {
                throw innerErr;
              }
            }
          }
          setDraft('');
          setReplyingTo(null);
          socketRef.current?.stopTyping();
          unstage(item);
          caption = '';
          replyToId = undefined;
        }
      } catch (err) {
        setSendError(err instanceof Error ? err.message : 'Unable to send the attachment.');
        if (err instanceof ChatApiError && err.status === 403) {
          await refreshRules();
          await refreshChatAccess();
          onWriteForbidden?.();
        }
      } finally {
        setSending(false);
      }
      return;
    }
    if (!check.ok) return;
    const useE2ee = e2ee.enabled && e2ee.engine !== null;
    if (useE2ee && !e2ee.ready) {
      setSendError('End-to-end encryption is still initializing. Please try again in a moment.');
      return;
    }
    if (shouldStackInSlowMode && typeof client.enqueueMessage === 'function') {
      setSending(true);
      setSendError(null);
      try {
        let e2eeEnvelope: { e2eeVersion: 1; e2eeEpoch: number; e2eeCiphertext: string; e2eeSenderDeviceId: string } | undefined;
        if (useE2ee && e2ee.engine) {
          e2eeEnvelope = await e2ee.engine.encryptPayload(groupId, {
            text: check.body,
            replyToId: replyingTo?.messageId ?? null,
          });
        }
        const queued = await client.enqueueMessage(
          groupId,
          e2eeEnvelope ? '' : check.body,
          replyingTo?.messageId,
          undefined,
          e2eeEnvelope,
        );
        setQueuedMessages((previous) => [...previous, queued]);
        setDraft('');
        setReplyingTo(null);
        socketRef.current?.stopTyping();
        void refreshChatAccess();
      } catch (err) {
        setSendError(err instanceof Error ? err.message : 'Unable to queue the message.');
        if (err instanceof ChatApiError && err.status === 403) {
          await refreshRules();
          await refreshChatAccess();
          onWriteForbidden?.();
        }
      } finally {
        setSending(false);
      }
      return;
    }
    // A retry of the same text after a failure reuses its ID, so it is never stored twice.
    const pending =
      pendingSendRef.current?.body === check.body && pendingSendRef.current.replyToId === replyingTo?.messageId
        ? pendingSendRef.current
        : { body: check.body, replyToId: replyingTo?.messageId, clientMessageId: crypto.randomUUID() };
    pendingSendRef.current = pending;
    setSending(true);
    setSendError(null);
    let e2eePayload: DecryptedMessagePayload | null = null;
    let e2eeEnvelope: { e2eeVersion: 1; e2eeEpoch: number; e2eeCiphertext: string; e2eeSenderDeviceId: string } | undefined;
    try {
      if (useE2ee && e2ee.engine) {
        e2eePayload = { text: pending.body, replyToId: pending.replyToId ?? null };
        e2eeEnvelope = await e2ee.engine.encryptPayload(groupId, e2eePayload);
      }
      const sent = await client.sendMessage(
        groupId,
        e2eeEnvelope ? '' : pending.body,
        pending.clientMessageId,
        pending.replyToId,
        undefined,
        e2eeEnvelope,
      );
      if (e2eePayload && e2ee.engine) {
        await e2ee.engine.cacheOwnSentPayload(sent.messageId, e2eePayload);
        setDecryptedById((prev) => ({ ...prev, [sent.messageId]: e2eePayload! }));
      }
      pendingSendRef.current = null;
      stickToBottomRef.current = true;
      setMessages((previous) => mergeMessages(previous, [sent]));
      markSlowModeCooldownLocal();
      setDraft('');
      setReplyingTo(null);
      socketRef.current?.stopTyping();
    } catch (err) {
      if (
        err instanceof ChatApiError &&
        err.status === 429 &&
        err.message.startsWith('Slow mode') &&
        typeof client.enqueueMessage === 'function'
      ) {
        try {
          const queued = await client.enqueueMessage(
            groupId,
            e2eeEnvelope ? '' : pending.body,
            pending.replyToId,
            undefined,
            e2eeEnvelope,
          );
          pendingSendRef.current = null;
          setQueuedMessages((previous) => [...previous, queued]);
          setDraft('');
          setReplyingTo(null);
          socketRef.current?.stopTyping();
          void refreshChatAccess();
          return;
        } catch (queueErr) {
          setSendError(queueErr instanceof Error ? queueErr.message : 'Unable to queue the message.');
          return;
        }
      }
      setSendError(err instanceof Error ? err.message : 'Unable to send the message.');
      // Refused: chat may have just been turned off, so show it as read only right away.
      if (err instanceof ChatApiError && err.status === 403) {
        await refreshRules();
        await refreshChatAccess();
        onWriteForbidden?.();
      }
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
      if (err instanceof ChatApiError && err.status === 403) {
        await refreshRules();
        onWriteForbidden?.();
      }
    }
  }

  async function votePoll(message: ChatMessageDto, optionId: string) {
    const previousPoll = message.poll;
    if (!previousPoll || previousPoll.closed) return;
    setMessages((previous) => applyOptimisticPollVote(previous, message.messageId, optionId));
    try {
      const updated = await client.votePoll(groupId, message.messageId, optionId);
      setMessages((previous) =>
        applyPollUpdate(previous, { messageId: message.messageId, poll: updated }, currentUserId),
      );
    } catch (err) {
      setMessages((previous) =>
        applyPollUpdate(previous, { messageId: message.messageId, poll: previousPoll }, currentUserId),
      );
      setSendError(err instanceof Error ? err.message : 'Unable to submit vote.');
    }
  }

  async function createPoll(request: CreatePollRequest) {
    const created = await client.createPoll(groupId, request);
    stickToBottomRef.current = true;
    setMessages((previous) => mergeMessages(previous, [created]));
    onCloseCreatePoll?.();
  }

  function startEdit(target: ChatMessageDto | null) {
    if (!target) {
      setEditingMessage(null);
      setDraft('');
      return;
    }
    setReplyingTo(null);
    setEditingMessage(target);
    setDraft(target.body ?? '');
  }

  /** Without a duration: unpins. */
  async function changePin(target: ChatMessageDto, duration: PinDuration | null) {
    try {
      const updated = duration
        ? await client.pinMessage(groupId, target.messageId, duration)
        : await client.unpinMessage(groupId, target.messageId);
      setMessages((previous) => mergeMessages(previous, [updated]));
      setPinnedList((previous) => {
        if (updated.pinnedAt) {
          return [updated, ...previous.filter((item) => item.messageId !== updated.messageId)];
        }
        return previous.filter((item) => item.messageId !== updated.messageId);
      });
    } catch (err) {
      setSendError(err instanceof Error ? err.message : 'Unable to update pinned message.');
    }
  }

  async function forwardConfirmed(target: ChatMessageDto, targetGroupId: string) {
    await client.forwardMessage(groupId, target.messageId, targetGroupId);
  }

  const pinnedNow = pinnedList.filter((message) => isPinned(message, pinClock));
  const activePinned = pinnedNow[0] ?? latestPinnedMessage(messages, pinClock);

  // Looks again when the next pin ends, at most an hour later (long timers are not reliable).
  useEffect(() => {
    const ends = pinnedList
      .filter((message) => message.pinnedUntil && isPinned(message, pinClock))
      .map((message) => Date.parse(message.pinnedUntil!));
    if (ends.length === 0) return;
    const wait = Math.min(Math.max(Math.min(...ends) - Date.now(), 0) + 50, 3_600_000);
    const timer = setTimeout(() => setPinClock(Date.now()), wait);
    return () => clearTimeout(timer);
  }, [pinnedList, pinClock]);

  async function deleteConfirmed() {
    const target = confirmDelete;
    if (!target) return;
    setDeletingId(target.messageId);
    try {
      const deleted = await client.deleteMessage(groupId, target.messageId);
      setMessages((previous) => mergeMessages(previous, [deleted]));
      setPinnedList((previous) => previous.filter((item) => item.messageId !== deleted.messageId));
      if (editingMessage?.messageId === deleted.messageId) {
        setEditingMessage(null);
      }
      setConfirmDelete(null);
    } catch (err) {
      setSendError(err instanceof Error ? err.message : 'Unable to delete the message.');
      setConfirmDelete(null);
    } finally {
      setDeletingId(null);
    }
  }

  const accessReadOnlyReason = useMemo(() => {
    if (readOnlyReason?.trim()) return readOnlyReason.trim();
    if (!chatAccess || conversationKind === 'DIRECT' || chatAccess.isOwner) return null;
    if (chatAccess.frozen) return 'This group is frozen and read-only.';
    if (chatAccess.chatMuted) {
      return chatAccess.mutedUntil
        ? `You are muted in this chat until ${new Date(chatAccess.mutedUntil).toLocaleString()}.`
        : 'You are muted from sending messages in this group.';
    }
    if (chatAccess.sendMessagesMode === 'OWNER_ONLY') {
      return 'Only the group owner can send messages in this group.';
    }
    return null;
  }, [readOnlyReason, chatAccess, conversationKind]);

  const rulesWritable =
    rules.chatEnabled && (conversationKind !== 'DIRECT' || rules.directMessagesEnabled !== false);
  const canWrite = rulesWritable && !accessReadOnlyReason;
  const canVotePoll = rulesWritable && !chatAccess?.chatMuted && !chatAccess?.frozen;
  const liveMediaAllowed = !chatAccess || conversationKind === 'DIRECT' || chatAccess.isOwner || chatAccess.allowMemberMedia;
  const liveFilesAllowed = !chatAccess || conversationKind === 'DIRECT' || chatAccess.isOwner || chatAccess.allowMemberFiles;
  const liveVoiceAllowed = !chatAccess || conversationKind === 'DIRECT' || chatAccess.isOwner || chatAccess.allowMemberVoice;
  const livePollsAllowed = !chatAccess || conversationKind === 'DIRECT' || chatAccess.isOwner || chatAccess.allowMemberPolls;
  const effectiveAttachItems = useMemo(() => {
    if (!attachItems) return undefined;
    return attachItems.filter((item) => {
      if (item.id === 'chat-media' || item.id === 'chat-photo' || item.id === 'chat-video') return liveMediaAllowed;
      if (item.id === 'file') return liveFilesAllowed;
      if (item.id === 'poll') return livePollsAllowed;
      return true;
    });
  }, [attachItems, liveMediaAllowed, liveFilesAllowed, livePollsAllowed]);
  const effectiveCanSendVoice = canSendVoice && liveVoiceAllowed;
  const voice = useVoiceRecorder({ enabled: canWrite && effectiveCanSendVoice, send: sendVoice, onError: setSendError });

  useEffect(() => {
    if (!canWrite || !isFlagOn('FEATURE_TYPING_INDICATOR')) return undefined;
    if (voice.phase !== 'starting' && voice.phase !== 'recording') return undefined;
    socketRef.current?.typing(Date.now(), 'recording');
    const timer = window.setInterval(() => {
      socketRef.current?.typing(Date.now(), 'recording');
    }, TYPING_INTERVAL_MS);
    return () => {
      window.clearInterval(timer);
      if (draftRef.current.trim()) socketRef.current?.typing(Date.now(), 'typing');
      else socketRef.current?.stopTyping();
    };
  }, [voice.phase, canWrite]);

  const offered = (id: string) => Boolean(effectiveAttachItems?.some((item) => item.id === id && !item.soon));
  const takesMedia = offered('chat-media');
  const takesPhotos = offered('chat-photo') || takesMedia;
  const takesFiles = offered('file');
  const takesVideos = offered('chat-video') || takesMedia;
  const panelRef = useRef<HTMLDivElement | null>(null);
  const dropping = useFileDrop(
    panelRef,
    canWrite && !sending && !editingMessage && voice.phase === 'idle' && (takesPhotos || takesFiles || takesVideos),
    ({ files, folders }) => {
      const chosen = files.flatMap((file): { kind: ChatAttachmentKind; file: File }[] => {
        const isVideo = videoMimeType({ kind: 'FILE', contentType: file.type, fileName: file.name });
        if (PHOTO_TYPES.includes(file.type)) return takesPhotos ? [{ kind: 'IMAGE', file }] : [];
        if (isVideo) return takesVideos ? [{ kind: 'FILE', file }] : [];
        return takesFiles ? [{ kind: 'FILE', file }] : [];
      });
      stageFiles(chosen);
      if (folders) setSendError('Folders cannot be sent. Drop the files inside instead.');
      else if (chosen.length < files.length) setSendError('Some selected file types are currently disabled by group permissions.');
    },
  );

  return (
    <div className="cu-chat-panel" ref={panelRef}>
      {dropping && (
        <div className="cu-chat-drop" aria-hidden="true">
          <Icon name={takesFiles ? 'file' : 'image'} size={36} />
          <strong>{takesFiles ? 'Drop photos and files here' : 'Drop photos here'}</strong>
        </div>
      )}
      {searchOpen && (
        <ChatSearch
          messages={renderedMessages}
          search={
            !e2ee.enabled && isFlagOn('FEATURE_CHAT_SEARCH')
              ? (query, before) => client.searchMessages(groupId, query, before)
              : undefined
          }
          namesById={namesById}
          currentUserId={currentUserId}
          onPick={jumpToMessage}
          onClose={() => {
            setFoundId(null);
            onCloseSearch?.();
          }}
        />
      )}
      <input
        ref={mediaInputRef}
        type="file"
        multiple
        accept={[...PHOTO_TYPES, 'video/mp4', 'video/webm', '.mp4', '.webm'].join(',')}
        className="cu-sr-only"
        aria-label="Choose a photo or video to send in chat"
        onChange={(event) => {
          stageMediaFiles([...(event.target.files ?? [])]);
          event.target.value = '';
        }}
      />
      <input
        ref={photoInputRef}
        type="file"
        accept={PHOTO_TYPES.join(',')}
        className="cu-sr-only"
        aria-label="Choose a photo to send in chat"
        onChange={(event) => {
          stageFiles([...(event.target.files ?? [])].map((file) => ({ kind: 'IMAGE', file })));
          event.target.value = '';
        }}
      />
      <input
        ref={videoInputRef}
        type="file"
        accept="video/mp4,video/webm,.mp4,.webm"
        className="cu-sr-only"
        aria-label="Choose a video to send in chat"
        onChange={(event) => {
          stageFiles([...(event.target.files ?? [])].map((file) => ({ kind: 'FILE', file })));
          event.target.value = '';
        }}
      />
      <input
        ref={fileInputRef}
        type="file"
        className="cu-sr-only"
        aria-label="Choose a file to send in chat"
        onChange={(event) => {
          stageFiles([...(event.target.files ?? [])].map((file) => ({ kind: 'FILE', file })));
          event.target.value = '';
        }}
      />
      <ChatView
        logRef={logRef}
        voice={isFlagOn('FEATURE_VOICE_MESSAGES') ? voice : undefined}
        stagedAttachments={staged}
        onUnstageAttachment={(id) => {
          const item = staged.find((entry) => entry.id === id);
          if (item) unstage(item);
        }}
        onToggleStagedViewOnce={(id) => {
          setStaged((previous) =>
            previous.map((item) => (item.id === id ? { ...item, viewOnce: !item.viewOnce } : item)),
          );
        }}
        onPickAttachment={(kind) => {
          if (kind === 'MEDIA') mediaInputRef.current?.click();
          else if (kind === 'IMAGE') photoInputRef.current?.click();
          else if (kind === 'VIDEO') videoInputRef.current?.click();
          else fileInputRef.current?.click();
        }}
        onLogScroll={(event) => {
          const log = event.currentTarget;
          const fromBottom = log.scrollHeight - log.scrollTop - log.clientHeight;
          // Only scrolling up lets go of the end: a photo that loads also moves it away.
          if (fromBottom < 80) stickToBottomRef.current = true;
          else if (log.scrollTop < scrollTopRef.current) stickToBottomRef.current = false;
          scrollTopRef.current = log.scrollTop;
          setScrolledUp(fromBottom > 300);
        }}
        attachItems={effectiveAttachItems}
        highlightedId={foundId}
        scrolledUp={scrolledUp}
        onJumpToNewest={jumpToNewest}
        readPositions={reads}
        replyingTo={replyingTo}
        onReply={
          isFlagOn('FEATURE_MESSAGE_REPLIES')
            ? (target) => {
                if (target) setEditingMessage(null);
                setReplyingTo(target);
              }
            : undefined
        }
        editingMessage={editingMessage}
        onEdit={isFlagOn('FEATURE_EDIT_MESSAGE') ? startEdit : undefined}
        onPinToggle={
          isFlagOn('FEATURE_PIN_MESSAGE')
            ? (target) => {
                if (isPinned(target)) void changePin(target, null);
                else setPinTarget(target);
              }
            : undefined
        }
        onShowPinnedList={() => {
          setPinClock(Date.now());
          setPinnedListOpen(true);
        }}
        typing={
          isFlagOn('FEATURE_TYPING_INDICATOR')
            ? typingMembers.map(({ userId, activity }) => ({
                userId,
                name: namesById.get(userId) ?? 'Someone',
                activity,
              }))
            : undefined
        }
        onForward={isFlagOn('FEATURE_FORWARD_MESSAGE') ? setForwardTarget : undefined}
        pinnedMessage={activePinned}
        canPin={canPin}
        onOpenPinned={jumpToMessage}
        onReact={
          isFlagOn('FEATURE_MESSAGE_REACTIONS') && rules.chatEnabled
            ? (message, emoji) => void react(message, emoji)
            : undefined
        }
        onVotePoll={
          (conversationKind !== 'DIRECT' || isFlagOn('FEATURE_DIRECT_CARDS')) && isFlagOn('FEATURE_POLLS') && canVotePoll
            ? (message, optionId) => void votePoll(message, optionId)
            : undefined
        }
        cardHost={cardHost}
        onOpenQuote={jumpToMessage}
        conversationKind={conversationKind}
        readOnlyReason={accessReadOnlyReason}
        canModerateDelete={canModerateDelete || Boolean(chatAccess?.isOwner)}
        canVotePoll={canVotePoll}
        canSendVoice={effectiveCanSendVoice}
        slowModeSeconds={chatAccess && !chatAccess.isOwner ? chatAccess.slowModeSeconds : 0}
        remainingCooldownSeconds={remainingCooldownSeconds}
        queuedMessages={queuedMessages}
        onCancelQueued={(queueId) => void cancelQueued(queueId)}
        queueClockMs={queueClockMs}
        emptyDescription={emptyDescription}
        messages={renderedMessages}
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
          if (canWrite && isFlagOn('FEATURE_TYPING_INDICATOR')) {
            if (text.trim()) socketRef.current?.typing(Date.now(), 'typing');
            else if (voice.phase === 'idle') socketRef.current?.stopTyping();
          }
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
        subtitle={
          conversationKind === 'DIRECT'
            ? 'The other person will see “Message deleted” instead.'
            : 'Everyone in the group will see “Message deleted” instead.'
        }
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
        <p className="cu-chat-confirm-body">{confirmDelete ? messagePreviewText(confirmDelete) : ''}</p>
      </Modal>
      <PinDurationModal
        key={pinTarget?.messageId ?? 'none'}
        message={pinTarget}
        onClose={() => setPinTarget(null)}
        onPin={async (target, duration) => {
          await changePin(target, duration);
          setPinTarget(null);
        }}
      />
      <PinnedListModal
        open={pinnedListOpen}
        messages={pinnedNow}
        senderName={(senderId) => senderLabel({ senderId }, namesById, currentUserId)}
        canPin={canPin}
        now={pinClock}
        onClose={() => setPinnedListOpen(false)}
        onOpen={jumpToMessage}
        onUnpin={(target) => void changePin(target, null)}
      />
      {openExpense && !expenseActions.active && (
        <ExpenseDetailModal
          groupId={groupId}
          expense={openExpense}
          memberName={cardHost.memberName}
          paymentRule={paymentRule}
          payNow={payingExpense}
          onChanged={expenseChanged}
          onClose={() => setOpenExpenseId(null)}
          onEdit={expenseActions.editFor(openExpense)}
          onDelete={expenseActions.deleteFor(openExpense)}
        />
      )}
      {expenseActions.windows}
      <CreatePollModal open={createPollOpen} onClose={() => onCloseCreatePoll?.()} onSubmit={createPoll} />
      <ForwardMessageModal
        message={forwardTarget}
        sourceGroupId={groupId}
        onClose={() => setForwardTarget(null)}
        onForward={forwardConfirmed}
      />
    </div>
  );
}