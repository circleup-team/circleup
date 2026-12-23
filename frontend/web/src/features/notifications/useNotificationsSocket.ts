import { useEffect, useRef, useState } from 'react';
import { isAccessTokenExpiring, type AuthSession } from '../../shared/auth/index.ts';
import { resolveNotificationsGatewayRoot } from './notificationsClient.ts';
import type { NotificationDto, NotificationSocketStatus } from './types.ts';

export interface NotificationWebSocketLike {
  readyState: number;
  onopen: ((event: unknown) => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  onerror: ((event: unknown) => void) | null;
  onclose: ((event: unknown) => void) | null;
  close(code?: number, reason?: string): void;
}

export interface UseNotificationsSocketOptions {
  enabled: boolean;
  apiBaseUrl: string;
  userId?: string;
  getSession: () => AuthSession | null;
  refreshSession: () => Promise<AuthSession>;
  onNotification: (notification: NotificationDto) => void;
  onReconnectOpen?: () => void;
  createSocket?: (url: string) => NotificationWebSocketLike;
}

/**
 * Exponential backoff delay for WebSocket reconnection (1s, 2s, 4s, ..., capped at 30s).
 */
export function computeReconnectDelayMs(attempt: number): number {
  return Math.min(30_000, 1_000 * 2 ** Math.max(0, Math.min(attempt, 5)));
}

/**
 * Builds the secure WebSocket URL for {@code /ws/notifications}, forwarding the access token
 * as a {@code token} query parameter because browser WebSocket APIs cannot send custom headers.
 */
export function buildNotificationWebSocketUrl(apiBaseUrl: string, accessToken: string): string {
  const envOverride =
    typeof import.meta !== 'undefined' && import.meta.env
      ? (import.meta.env.VITE_NOTIFICATIONS_WS_URL as unknown)
      : undefined;
  const base =
    typeof envOverride === 'string' && envOverride.trim()
      ? envOverride.trim()
      : `${resolveNotificationsGatewayRoot(apiBaseUrl)}/ws/notifications`;
  const wssBase = base.replace(/^(?:https?|wss?):\/\//i, 'wss://');
  const separator = wssBase.includes('?') ? '&' : '?';
  return `${wssBase}${separator}token=${encodeURIComponent(accessToken)}`;
}

/**
 * Parses an incoming WebSocket message text into a {@link NotificationDto} if valid.
 */
export function parseIncomingNotification(raw: unknown): NotificationDto | null {
  let candidate: unknown = raw;
  if (typeof raw === 'string') {
    try {
      candidate = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (!candidate || typeof candidate !== 'object') {
    return null;
  }
  const obj = candidate as Record<string, unknown>;
  if (
    typeof obj.id !== 'string' ||
    typeof obj.userId !== 'string' ||
    typeof obj.notificationType !== 'string' ||
    typeof obj.title !== 'string' ||
    typeof obj.message !== 'string' ||
    typeof obj.createdAt !== 'string'
  ) {
    return null;
  }
  return {
    id: obj.id,
    userId: obj.userId,
    groupId: typeof obj.groupId === 'string' ? obj.groupId : null,
    notificationType: obj.notificationType,
    title: obj.title,
    message: obj.message,
    data:
      obj.data && typeof obj.data === 'object' && !Array.isArray(obj.data)
        ? (obj.data as Record<string, unknown>)
        : {},
    read: Boolean(obj.read),
    createdAt: obj.createdAt,
  };
}

/**
 * Merges and deduplicates notifications by {@code id}, keeping newer states and ordering by
 * {@code createdAt} descending.
 */
export function mergeAndDeduplicateNotifications(
  existing: readonly NotificationDto[],
  incoming: readonly NotificationDto[],
): NotificationDto[] {
  const byId = new Map<string, NotificationDto>();
  for (const item of existing) {
    byId.set(item.id, item);
  }
  for (const item of incoming) {
    const previous = byId.get(item.id);
    if (!previous) {
      byId.set(item.id, item);
    } else {
      byId.set(item.id, {
        ...previous,
        ...item,
        read: previous.read || item.read,
      });
    }
  }
  return Array.from(byId.values()).sort(
    (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt),
  );
}

/**
 * Maintains an authenticated {@code /ws/notifications} WebSocket connection with automatic
 * token refresh, exponential backoff reconnection, and full cleanup on unmount.
 */
export function useNotificationsSocket({
  enabled,
  apiBaseUrl,
  userId,
  getSession,
  refreshSession,
  onNotification,
  onReconnectOpen,
  createSocket,
}: UseNotificationsSocketOptions): { status: NotificationSocketStatus } {
  const [status, setStatus] = useState<NotificationSocketStatus>('disconnected');
  const getSessionRef = useRef(getSession);
  const refreshSessionRef = useRef(refreshSession);
  const onNotificationRef = useRef(onNotification);
  const onReconnectOpenRef = useRef(onReconnectOpen);
  const createSocketRef = useRef(createSocket);

  useEffect(() => {
    getSessionRef.current = getSession;
    refreshSessionRef.current = refreshSession;
    onNotificationRef.current = onNotification;
    onReconnectOpenRef.current = onReconnectOpen;
    createSocketRef.current = createSocket;
  }, [getSession, refreshSession, onNotification, onReconnectOpen, createSocket]);

  useEffect(() => {
    if (!enabled || !userId || typeof WebSocket === 'undefined') {
      return;
    }

    let stopped = false;
    let attempt = 0;
    let hasConnectedOnce = false;
    let activeSocket: NotificationWebSocketLike | null = null;
    let reconnectTimer: number | null = null;

    function clearTimer() {
      if (reconnectTimer !== null) {
        window.clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
    }

    function detachSocket(socket: NotificationWebSocketLike | null) {
      if (!socket) return;
      socket.onopen = null;
      socket.onmessage = null;
      socket.onerror = null;
      socket.onclose = null;
      try {
        socket.close(1000, 'cleanup');
      } catch {
        // Best effort close.
      }
    }

    function scheduleReconnect() {
      if (stopped) return;
      clearTimer();
      setStatus('reconnecting');
      const delay = computeReconnectDelayMs(attempt);
      attempt += 1;
      reconnectTimer = window.setTimeout(() => {
        void connect();
      }, delay);
    }

    async function connect() {
      if (stopped) return;
      setStatus(hasConnectedOnce ? 'reconnecting' : 'connecting');

      let session = getSessionRef.current();
      if (!session?.accessToken) {
        setStatus('disconnected');
        return;
      }

      if (isAccessTokenExpiring(session, 30)) {
        try {
          session = await refreshSessionRef.current();
        } catch {
          scheduleReconnect();
          return;
        }
      }
      if (stopped || !session?.accessToken) return;

      const url = buildNotificationWebSocketUrl(apiBaseUrl, session.accessToken);
      let socket: NotificationWebSocketLike;
      try {
        socket = createSocketRef.current
          ? createSocketRef.current(url)
          : (new WebSocket(url) as unknown as NotificationWebSocketLike);
      } catch {
        scheduleReconnect();
        return;
      }

      activeSocket = socket;

      socket.onopen = () => {
        if (stopped || activeSocket !== socket) return;
        const isReconnect = hasConnectedOnce;
        hasConnectedOnce = true;
        attempt = 0;
        setStatus('connected');
        if (isReconnect) {
          onReconnectOpenRef.current?.();
        }
      };

      socket.onmessage = (event) => {
        if (stopped || activeSocket !== socket) return;
        const parsed = parseIncomingNotification(event.data);
        if (parsed) {
          onNotificationRef.current(parsed);
        }
      };

      socket.onerror = () => {
        // Browser emits close immediately after error; reconnect is handled in onclose.
      };

      socket.onclose = () => {
        if (stopped || activeSocket !== socket) return;
        activeSocket = null;
        scheduleReconnect();
      };
    }

    // Start asynchronously so state transitions happen inside callbacks rather than effect body.
    reconnectTimer = window.setTimeout(() => {
      void connect();
    }, 0);

    return () => {
      stopped = true;
      clearTimer();
      const socket = activeSocket;
      activeSocket = null;
      detachSocket(socket);
      setStatus('disconnected');
    };
  }, [enabled, userId, apiBaseUrl]);

  return { status: enabled && userId ? status : 'disconnected' };
}
