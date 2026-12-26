import type { CallEndReason, CallSignal, CallType, IncomingCall } from './types.ts';

/** How long a ring stays on screen without an answer; matches Call Service's default ring timeout. */
export const RING_TIMEOUT_MS = 60_000;

const END_REASONS: readonly CallEndReason[] = [
  'ENDED_BY_USER',
  'EVERYONE_LEFT',
  'EVERYONE_DECLINED',
  'ROOM_FAILED',
  'NO_ANSWER',
  'MAX_DURATION',
];

/** Notification as Group Service sends it over {@code /ws/notifications} and {@code GET /api/v1/notifications}. */
export interface NotificationPayload {
  id?: string;
  userId?: string;
  groupId?: string | null;
  notificationType?: string;
  title?: string;
  message?: string;
  data?: Record<string, unknown> | null;
  read?: boolean;
  createdAt?: string;
}

function readString(data: Record<string, unknown>, key: string): string | null {
  const value = data[key];
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

/** A notification from the parsed object or the raw WebSocket text; {@code null} if it is neither. */
export function parseNotificationPayload(raw: unknown): NotificationPayload | null {
  let payload: unknown = raw;
  if (typeof raw === 'string') {
    try {
      payload = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  return payload && typeof payload === 'object' && !Array.isArray(payload) ? (payload as NotificationPayload) : null;
}

/**
 * Turns a Group Service notification into a call signal, or {@code null} when it is not about a
 * call or lacks the call ID. Accepts the parsed object or the raw WebSocket text.
 */
export function parseCallSignal(raw: unknown, nowMs: number = Date.now()): CallSignal | null {
  const notification = parseNotificationPayload(raw);
  if (!notification) {
    return null;
  }
  const data = notification.data && typeof notification.data === 'object' ? notification.data : {};
  const callId = readString(data, 'callId');
  const callScope = readString(data, 'callScope') === 'DIRECT' ? 'DIRECT' : undefined;
  const groupId = readString(data, 'groupId') ?? notification.groupId ?? null;
  const targetUserId = readString(data, 'targetUserId');
  if (!callId || (!groupId && callScope !== 'DIRECT')) {
    return null;
  }

  switch (notification.notificationType) {
    case 'CALL_RINGING': {
      // Rung again by someone in the call, who need not be the one who started it.
      const startedBy = readString(data, 'rungBy') ?? readString(data, 'startedBy');
      if (!startedBy) {
        return null;
      }
      const callType: CallType = readString(data, 'callType') === 'VIDEO' ? 'VIDEO' : 'AUDIO';
      const createdAtMs = notification.createdAt ? Date.parse(notification.createdAt) : Number.NaN;
      const call: IncomingCall = {
        callId,
        groupId,
        callType,
        startedBy,
        eventId: readString(data, 'eventId'),
        ...(callScope ? { callScope } : {}),
        ...(callScope === 'DIRECT' && targetUserId ? { targetUserId } : {}),
        notificationId: notification.id ?? null,
        title: notification.title || (callType === 'VIDEO' ? 'Incoming video call' : 'Incoming audio call'),
        message: notification.message || (callScope === 'DIRECT' ? 'Tap to answer' : 'Tap to join the group call'),
        receivedAt: Number.isFinite(createdAtMs) ? Math.min(createdAtMs, nowMs) : nowMs,
      };
      return { kind: 'ringing', call };
    }
    case 'CALL_ENDED': {
      const reason = readString(data, 'endReason');
      return {
        kind: 'ended',
        callId,
        groupId,
        ...(callScope ? { callScope } : {}),
        endReason: reason && (END_REASONS as readonly string[]).includes(reason) ? (reason as CallEndReason) : null,
        message: notification.message || (callScope === 'DIRECT' ? 'The call has ended' : 'The group call has ended'),
      };
    }
    case 'CALL_DECLINED':
      return {
        kind: 'declined',
        callId,
        groupId,
        ...(callScope ? { callScope } : {}),
        userId: readString(data, 'userId'),
        message: notification.message || (callScope === 'DIRECT' ? 'Call declined' : 'A member declined the call'),
      };
    default:
      return null;
  }
}

/** Whether a ring is still worth showing. */
export function isRingFresh(call: Pick<IncomingCall, 'receivedAt'>, nowMs: number = Date.now()): boolean {
  return nowMs - call.receivedAt < RING_TIMEOUT_MS;
}

/**
 * WebSocket address of Group Service's notification stream through APISIX. Browsers cannot set an
 * {@code Authorization} header on a WebSocket, so the access token goes in the {@code token} query
 * parameter, which Auth Service's {@code /verify} reads from {@code X-Forwarded-Uri}.
 *
 * Always WebSocket Secure: since the token is in the URL, an {@code http(s)://} or plain
 * {@code ws} address is upgraded to {@code wss://} (APISIX serves only HTTPS, as for REST).
 *
 * A relative base ({@code VITE_API_BASE_URL=/api/v1}, when the dev server proxies the gateway for
 * phones on the LAN) gets the page's host.
 */
export function buildNotificationsSocketUrl(
  apiBaseUrl: string,
  accessToken: string,
  override?: string,
  pageHost: string | undefined = (globalThis as { location?: { host?: string } }).location?.host,
): string {
  let base = override?.trim();
  if (!base) {
    const origin = apiBaseUrl.trim().replace(/\/+$/, '').replace(/\/api\/v1$/i, '');
    base = `${origin}/ws/notifications`;
  }
  if (base.startsWith('/') && !base.startsWith('//') && pageHost) {
    base = `wss://${pageHost}${base}`;
  }
  const wsBase = base.replace(/^(?:https?|wss?):\/\//i, 'wss://');
  const separator = wsBase.includes('?') ? '&' : '?';
  return `${wsBase}${separator}token=${encodeURIComponent(accessToken)}`;
}

/** Reads {@code VITE_NOTIFICATIONS_WS_URL} when set. */
export function resolveNotificationsSocketOverride(): string | undefined {
  const value =
    typeof import.meta !== 'undefined' && import.meta.env
      ? (import.meta.env.VITE_NOTIFICATIONS_WS_URL as unknown)
      : undefined;
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

/** Reconnect delay: 1s, 2s, 4s ... capped at 30s. */
export function reconnectDelayMs(attempt: number): number {
  return Math.min(30_000, 1_000 * 2 ** Math.max(0, Math.min(attempt, 5)));
}

export function describeEndReason(reason: CallEndReason | null | undefined): string {
  switch (reason) {
    case 'ENDED_BY_USER':
      return 'The call was ended for everyone.';
    case 'EVERYONE_LEFT':
      return 'Everyone left the call.';
    case 'EVERYONE_DECLINED':
      return 'Every member declined the call.';
    case 'ROOM_FAILED':
      return 'The call room could not be created.';
    case 'NO_ANSWER':
      return 'Nobody answered the call.';
    case 'MAX_DURATION':
      return 'The call reached its time limit.';
    default:
      return 'The call has ended.';
  }
}

/** {@code 65_000} → {@code "1:05"}, {@code 3_725_000} → {@code "1:02:05"}. */
export function formatCallDuration(elapsedMs: number): string {
  const totalSeconds = Math.max(0, Math.floor(elapsedMs / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const ss = String(seconds).padStart(2, '0');
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, '0')}:${ss}` : `${minutes}:${ss}`;
}

export function callPath(callId: string): string {
  return `/calls/${encodeURIComponent(callId)}`;
}

export interface WebSocketLike {
  onopen: ((event: unknown) => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  onclose: ((event: unknown) => void) | null;
  onerror: ((event: unknown) => void) | null;
  close(code?: number, reason?: string): void;
}

export interface CallSignalSocketOptions {
  /** Builds the URL for the next connection, with a fresh access token; {@code null} to stop. */
  resolveUrl: () => Promise<string | null>;
  onSignal: (signal: CallSignal) => void;
  /** Every notification on the stream, call or not (events use it for "join now" and reminders). */
  onNotification?: (notification: NotificationPayload) => void;
  /** Called on every successful (re)connect, so missed rings can be caught up. */
  onOpen?: () => void;
  createSocket?: (url: string) => WebSocketLike;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
}

/**
 * Keeps one notification WebSocket open while started, reconnecting with backoff. Each attempt asks
 * for a new URL so a refreshed access token is used after expiry.
 */
export class CallSignalSocket {
  private readonly options: Required<Omit<CallSignalSocketOptions, 'onOpen' | 'onNotification'>> &
    Pick<CallSignalSocketOptions, 'onOpen' | 'onNotification'>;
  private socket: WebSocketLike | null = null;
  private timer: unknown = null;
  private attempt = 0;
  private running = false;

  constructor(options: CallSignalSocketOptions) {
    this.options = {
      createSocket: (url) => new WebSocket(url) as unknown as WebSocketLike,
      setTimer: (fn, ms) => setTimeout(fn, ms),
      clearTimer: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
      ...options,
    };
  }

  start(): void {
    if (this.running) {
      return;
    }
    this.running = true;
    void this.connect();
  }

  stop(): void {
    this.running = false;
    if (this.timer !== null) {
      this.options.clearTimer(this.timer);
      this.timer = null;
    }
    const socket = this.socket;
    this.socket = null;
    if (socket) {
      socket.onclose = null;
      socket.onmessage = null;
      socket.onerror = null;
      socket.onopen = null;
      try {
        socket.close(1000, 'client stopped');
      } catch {
        // already closed
      }
    }
  }

  private async connect(): Promise<void> {
    let url: string | null = null;
    try {
      url = await this.options.resolveUrl();
    } catch {
      url = null;
      if (this.running) {
        this.scheduleReconnect();
      }
      return;
    }
    if (!this.running || !url) {
      return;
    }

    let socket: WebSocketLike;
    try {
      socket = this.options.createSocket(url);
    } catch {
      this.scheduleReconnect();
      return;
    }
    this.socket = socket;
    socket.onopen = () => {
      this.attempt = 0;
      this.options.onOpen?.();
    };
    socket.onmessage = (event) => {
      const payload = parseNotificationPayload(event.data);
      if (!payload) {
        return;
      }
      this.options.onNotification?.(payload);
      const signal = parseCallSignal(payload);
      if (signal) {
        this.options.onSignal(signal);
      }
    };
    socket.onerror = () => {
      // onclose follows and schedules the reconnect.
    };
    socket.onclose = () => {
      if (this.socket === socket) {
        this.socket = null;
      }
      if (this.running) {
        this.scheduleReconnect();
      }
    };
  }

  private scheduleReconnect(): void {
    if (this.timer !== null) {
      return;
    }
    const delay = reconnectDelayMs(this.attempt);
    this.attempt += 1;
    this.timer = this.options.setTimer(() => {
      this.timer = null;
      if (this.running) {
        void this.connect();
      }
    }, delay);
  }
}
