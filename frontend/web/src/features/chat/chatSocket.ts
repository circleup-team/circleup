import { chatReconnectDelayMs, parseChatFrame } from './chatLogic.ts';
import type { ChatEventFrame, ChatReadFrame, ChatSocketStatus } from './types.ts';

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
  groupId: string;
  /** The {@code /ws/chat} URL with a fresh token, or null when signed out. */
  getUrl: () => Promise<string | null>;
  onEvent: (event: ChatEventFrame) => void;
  /** A member has read further. */
  onRead?: (event: ChatReadFrame) => void;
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

/**
 * Follows one group's chat on {@code /ws/chat}: subscribes when the socket opens, pings every 25 s,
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

  constructor(options: ChatSocketOptions) {
    this.options = options;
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

  stop(): void {
    this.stopped = true;
    this.clearTimers();
    const socket = this.socket;
    this.socket = null;
    if (socket) {
      socket.onopen = socket.onmessage = socket.onerror = socket.onclose = null;
      try {
        if (socket.readyState === OPEN) {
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
      socket.send(JSON.stringify({ type: 'SUBSCRIBE', groupId: this.options.groupId }));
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
      if (frame.type === 'SUBSCRIBED' && frame.groupId === this.options.groupId) {
        this.attempt = 0;
        this.options.onStatus?.('live');
        if (this.subscribedOnce) this.options.onResubscribed?.();
        this.subscribedOnce = true;
      } else if ((frame.type === 'MESSAGE' || frame.type === 'DELETED') && frame.groupId === this.options.groupId) {
        this.options.onEvent(frame);
      } else if (frame.type === 'READ' && frame.groupId === this.options.groupId) {
        this.options.onRead?.(frame);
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
