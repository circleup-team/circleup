import { chatReconnectDelayMs, parseChatFrame } from './chatLogic.ts';
import type {
  ChatCardsChangedFrame,
  ChatE2eeEventFrame,
  ChatEventFrame,
  ChatPollUpdatedFrame,
  ChatQueueUpdatedFrame,
  ChatReactionFrame,
  ChatReadFrame,
  ChatSocketStatus,
  ChatTypingActivity,
  ChatTypingFrame,
  ChatViewOnceOpenedFrame,
} from './types.ts';

/** The parts of a browser WebSocket that {@link ChatSocket} uses, so tests can pass a fake. */
export interface ChatWebSocketLike {
  readyState: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  onopen: ((event: unknown) => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  onerror: ((event: unknown) => void) | null;
  onclose: ((event: unknown) => void) | null;
}

export interface ChatSocketTimers {
  setTimeout(handler: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
  setInterval(handler: () => void, ms: number): unknown;
  clearInterval(handle: unknown): void;
}

export interface ChatSocketOptions {
  /** Without a group the socket follows no chat; being connected shows the user as online. */
  groupId?: string;
  /** Group or direct IDs watched in the sidebar for live typing/recording and message preview updates. */
  watchGroupIds?: readonly string[];
  /** The {@code /ws/chat} URL with a fresh token, or null when signed out. */
  getUrl: () => Promise<string | null>;
  onEvent?: (event: ChatEventFrame) => void;
  /** A member has read further. */
  onRead?: (event: ChatReadFrame) => void;
  /** Another member is writing. */
  onTyping?: (event: ChatTypingFrame) => void;
  /** Someone set or removed their emoji on a message. */
  onReaction?: (event: ChatReactionFrame) => void;
  /** Someone voted or cleared their vote on a poll. */
  onPollUpdated?: (event: ChatPollUpdatedFrame) => void;
  /** Cards of one type have new data in the service that owns them. */
  onCardsChanged?: (event: ChatCardsChangedFrame) => void;
  /** The sender's slow-mode queued message stack changed or released an item. */
  onQueueUpdated?: (event: ChatQueueUpdatedFrame) => void;
  /** The signed-in user opened a one-time photo or video in another tab. */
  onViewOnceOpened?: (event: ChatViewOnceOpenedFrame) => void;
  /** An MLS E2EE Commit or Welcome was published in this chat. */
  onE2eeEvent?: (event: ChatE2eeEventFrame) => void;
  onStatus?: (status: ChatSocketStatus) => void;
  /** An ERROR frame, e.g. "You are not a member of this group". */
  onServerError?: (message: string) => void;
  /** Subscribed again after a drop: messages may have been missed, so reload. */
  onResubscribed?: () => void;
  createSocket?: (url: string) => ChatWebSocketLike;
  timers?: ChatSocketTimers;
  /** Keeps the gateway from closing an idle socket. */
  pingIntervalMs?: number;
}

const OPEN = 1;

/** While someone writes, the others hear it this often. */
export const TYPING_INTERVAL_MS = 3_000;

/**
 * Follows one group's chat (or none) on {@code /ws/chat}: subscribes when the socket opens, pings every 25 s,
 * and reconnects with backoff (1 s, 2 s ... 30 s) when it drops. While it is subscribed, Chat
 * Service counts the member as having the chat open, so they get the messages live instead of a
 * notification.
 */
export class ChatSocket {
  private readonly options: ChatSocketOptions;
  private readonly timers: ChatSocketTimers;
  private socket: ChatWebSocketLike | null = null;
  private reconnectTimer: unknown = null;
  private pingTimer: unknown = null;
  private attempt = 0;
  private subscribedOnce = false;
  private stopped = true;
  private lastTypingAt = 0;
  private lastTypingActivity: ChatTypingActivity = 'typing';
  private typingActive = false;
  private watchedGroupIds: Set<string>;

  constructor(options: ChatSocketOptions) {
    this.options = options;
    this.watchedGroupIds = new Set((options.watchGroupIds ?? []).filter(Boolean));
    this.timers = options.timers ?? {
      setTimeout: (handler, ms) => globalThis.setTimeout(handler, ms),
      clearTimeout: (handle) => globalThis.clearTimeout(handle as ReturnType<typeof setTimeout>),
      setInterval: (handler, ms) => globalThis.setInterval(handler, ms),
      clearInterval: (handle) => globalThis.clearInterval(handle as ReturnType<typeof setInterval>),
    };
  }

  start(): void {
    if (!this.stopped) return;
    this.stopped = false;
    void this.connect();
  }

  /** Tells the others that you are writing or recording; repeated keepalives of the same activity send at most every 3 s. */
  typing(now: number = Date.now(), activity: ChatTypingActivity = 'typing'): void {
    if (!this.options.groupId || this.socket?.readyState !== OPEN) return;
    if (this.typingActive && activity === this.lastTypingActivity && now - this.lastTypingAt < TYPING_INTERVAL_MS) return;
    this.lastTypingAt = now;
    this.lastTypingActivity = activity;
    this.typingActive = true;
    this.socket.send(
      JSON.stringify({
        type: 'TYPING',
        groupId: this.options.groupId,
        ...(activity !== 'typing' ? { activity } : {}),
      }),
    );
  }

  /** Tells the others immediately when composing stops (e.g. cleared draft or cancelled recording). */
  stopTyping(): void {
    if (!this.typingActive || !this.options.groupId || this.socket?.readyState !== OPEN) {
      this.typingActive = false;
      this.lastTypingAt = 0;
      this.lastTypingActivity = 'typing';
      return;
    }
    this.typingActive = false;
    this.lastTypingAt = 0;
    this.lastTypingActivity = 'typing';
    this.socket.send(JSON.stringify({ type: 'TYPING', groupId: this.options.groupId, active: false }));
  }

  /** Updates the set of sidebar chat IDs watched for live typing and message preview updates. */
  setWatchGroupIds(groupIds: readonly string[]): void {
    const next = new Set(groupIds.filter(Boolean));
    const added = [...next].filter((id) => !this.watchedGroupIds.has(id));
    const removed = [...this.watchedGroupIds].filter((id) => !next.has(id));
    this.watchedGroupIds = next;
    if (this.socket?.readyState !== OPEN) return;
    if (added.length > 0) this.socket.send(JSON.stringify({ type: 'WATCH', groupIds: added }));
    if (removed.length > 0) this.socket.send(JSON.stringify({ type: 'UNWATCH', groupIds: removed }));
  }

  stop(): void {
    this.stopped = true;
    this.clearTimers();
    const socket = this.socket;
    this.socket = null;
    if (socket) {
      socket.onopen = socket.onmessage = socket.onerror = socket.onclose = null;
      try {
        if (socket.readyState === OPEN && this.options.groupId) {
          socket.send(JSON.stringify({ type: 'UNSUBSCRIBE', groupId: this.options.groupId }));
        }
        socket.close(1000, 'left the chat');
      } catch {
        // Already closed.
      }
    }
    this.options.onStatus?.('offline');
  }

  private async connect(): Promise<void> {
    if (this.stopped) return;
    this.options.onStatus?.(this.subscribedOnce ? 'reconnecting' : 'connecting');
    let url: string | null;
    try {
      url = await this.options.getUrl();
    } catch {
      this.scheduleReconnect();
      return;
    }
    if (this.stopped) return;
    if (!url) {
      this.options.onStatus?.('offline');
      return;
    }
    let socket: ChatWebSocketLike;
    try {
      socket = this.options.createSocket
        ? this.options.createSocket(url)
        : (new WebSocket(url) as unknown as ChatWebSocketLike);
    } catch {
      this.scheduleReconnect();
      return;
    }
    this.socket = socket;

    socket.onopen = () => {
      if (this.socket !== socket) return;
      // With no chat to follow, the PONG says the connection is up.
      const { groupId } = this.options;
      socket.send(JSON.stringify(groupId ? { type: 'SUBSCRIBE', groupId } : { type: 'PING' }));
      if (this.watchedGroupIds.size > 0) {
        socket.send(JSON.stringify({ type: 'WATCH', groupIds: [...this.watchedGroupIds] }));
      }
      this.pingTimer = this.timers.setInterval(() => {
        if (this.socket === socket && socket.readyState === OPEN) {
          socket.send(JSON.stringify({ type: 'PING' }));
        }
      }, this.options.pingIntervalMs ?? 25_000);
    };

    socket.onmessage = (event) => {
      if (this.socket !== socket) return;
      const frame = parseChatFrame(event.data);
      if (!frame) return;
      const activeGroupId = this.options.groupId;
      const inFollowedOrWatched = (targetGroupId: string) =>
        targetGroupId === activeGroupId || this.watchedGroupIds.has(targetGroupId);
      if (frame.type === 'SUBSCRIBED' && frame.groupId === activeGroupId) {
        this.attempt = 0;
        this.options.onStatus?.('live');
        if (this.subscribedOnce) this.options.onResubscribed?.();
        this.subscribedOnce = true;
      } else if (frame.type === 'PONG' && !activeGroupId) {
        this.attempt = 0;
        this.options.onStatus?.('live');
      } else if (
        (frame.type === 'MESSAGE' ||
          frame.type === 'DELETED' ||
          frame.type === 'MESSAGE_EDITED' ||
          frame.type === 'MESSAGE_PINNED' ||
          frame.type === 'MESSAGE_UNPINNED') &&
        inFollowedOrWatched(frame.groupId)
      ) {
        this.options.onEvent?.(frame);
      } else if (frame.type === 'READ' && frame.groupId === activeGroupId) {
        this.options.onRead?.(frame);
      } else if (frame.type === 'TYPING' && inFollowedOrWatched(frame.groupId)) {
        this.options.onTyping?.(frame);
      } else if (frame.type === 'REACTION' && frame.groupId === activeGroupId) {
        this.options.onReaction?.(frame);
      } else if (frame.type === 'POLL_UPDATED' && frame.groupId === activeGroupId) {
        this.options.onPollUpdated?.(frame);
      } else if (frame.type === 'CARDS_CHANGED' && frame.groupId === activeGroupId) {
        this.options.onCardsChanged?.(frame);
      } else if (frame.type === 'QUEUE_UPDATED' && frame.groupId === activeGroupId) {
        this.options.onQueueUpdated?.(frame);
      } else if (frame.type === 'VIEW_ONCE_OPENED' && frame.groupId === activeGroupId) {
        this.options.onViewOnceOpened?.(frame);
      } else if ((frame.type === 'E2EE_COMMIT' || frame.type === 'E2EE_WELCOME') && frame.groupId === activeGroupId) {
        this.options.onE2eeEvent?.(frame);
      } else if (frame.type === 'ERROR') {
        this.options.onServerError?.(frame.message);
      }
    };

    socket.onerror = () => {
      // The browser follows an error with close; reconnecting happens there.
    };

    socket.onclose = () => {
      if (this.socket !== socket) return;
      this.socket = null;
      this.scheduleReconnect();
    };
  }

  private scheduleReconnect(): void {
    this.clearTimers();
    if (this.stopped) return;
    this.options.onStatus?.('reconnecting');
    const delay = chatReconnectDelayMs(this.attempt);
    this.attempt += 1;
    this.reconnectTimer = this.timers.setTimeout(() => {
      this.reconnectTimer = null;
      void this.connect();
    }, delay);
  }

  private clearTimers(): void {
    if (this.reconnectTimer !== null) {
      this.timers.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.pingTimer !== null) {
      this.timers.clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }
}
