import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useAuth } from '../../shared/auth/index.ts';
import { createNotificationsClient } from './notificationsClient.ts';
import { NotificationsContext, type NotificationsContextValue } from './notificationsContext.ts';
import type { NotificationDto } from './types.ts';
import {
  mergeAndDeduplicateNotifications,
  useNotificationsSocket,
} from './useNotificationsSocket.ts';

export interface NotificationsProviderProps {
  children: ReactNode;
  enableSocket?: boolean;
}

export function NotificationsProvider({
  children,
  enableSocket = true,
}: NotificationsProviderProps) {
  const { authorizedFetch, apiBaseUrl, isAuthenticated, user, session, refreshSession } = useAuth();
  const client = useMemo(
    () => createNotificationsClient(authorizedFetch, apiBaseUrl),
    [authorizedFetch, apiBaseUrl],
  );

  const [notifications, setNotifications] = useState<NotificationDto[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const sessionRef = useRef(session);
  const seenIdsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    sessionRef.current = session;
  }, [session]);

  const loadNotifications = useCallback(async () => {
    if (!isAuthenticated || !user?.id) {
      return;
    }
    setLoading(true);
    try {
      const [page, serverUnreadCount] = await Promise.all([
        client.listNotifications({ page: 0, size: 50 }),
        client.getUnreadCount(),
      ]);
      setNotifications((prev) => {
        const merged = mergeAndDeduplicateNotifications(prev, page.content);
        seenIdsRef.current = new Set(merged.map((item) => item.id));
        return merged;
      });
      setUnreadCount(serverUnreadCount);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load notifications.');
    } finally {
      setLoading(false);
    }
  }, [client, isAuthenticated, user?.id]);

  useEffect(() => {
    if (!isAuthenticated || !user?.id) {
      seenIdsRef.current.clear();
      return;
    }

    let cancelled = false;
    const timer = window.setTimeout(() => {
      if (cancelled) return;
      void (async () => {
        setLoading(true);
        try {
          const [page, serverUnreadCount] = await Promise.all([
            client.listNotifications({ page: 0, size: 50 }),
            client.getUnreadCount(),
          ]);
          if (cancelled) return;
          const sorted = mergeAndDeduplicateNotifications([], page.content);
          seenIdsRef.current = new Set(sorted.map((item) => item.id));
          setNotifications(sorted);
          setUnreadCount(serverUnreadCount);
          setError(null);
        } catch (err) {
          if (!cancelled) {
            setError(err instanceof Error ? err.message : 'Unable to load notifications.');
          }
        } finally {
          if (!cancelled) {
            setLoading(false);
          }
        }
      })();
    }, 0);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [client, isAuthenticated, user?.id]);

  const handleIncomingNotification = useCallback((incoming: NotificationDto) => {
    const alreadySeen = seenIdsRef.current.has(incoming.id);
    seenIdsRef.current.add(incoming.id);

    setNotifications((prev) => mergeAndDeduplicateNotifications(prev, [incoming]));
    if (!alreadySeen && !incoming.read) {
      setUnreadCount((count) => count + 1);
    }
  }, []);

  const getSession = useCallback(() => sessionRef.current, []);

  const { status: socketStatus } = useNotificationsSocket({
    enabled: enableSocket && isAuthenticated,
    apiBaseUrl,
    userId: user?.id,
    getSession,
    refreshSession,
    onNotification: handleIncomingNotification,
    onReconnectOpen: () => {
      void loadNotifications();
    },
  });

  const markAsRead = useCallback(
    async (notificationId: string) => {
      let wasUnread = false;
      setNotifications((prev) =>
        prev.map((item) => {
          if (item.id === notificationId) {
            wasUnread = !item.read;
            return { ...item, read: true };
          }
          return item;
        }),
      );
      if (wasUnread) {
        setUnreadCount((count) => Math.max(0, count - 1));
      }

      try {
        const updated = await client.markAsRead(notificationId);
        setNotifications((prev) => mergeAndDeduplicateNotifications(prev, [updated]));
      } catch (err) {
        await loadNotifications();
        throw err;
      }
    },
    [client, loadNotifications],
  );

  const markAllAsRead = useCallback(async () => {
    setNotifications((prev) => prev.map((item) => ({ ...item, read: true })));
    setUnreadCount(0);
    try {
      await client.markAllAsRead();
    } catch (err) {
      await loadNotifications();
      throw err;
    }
  }, [client, loadNotifications]);

  const value = useMemo<NotificationsContextValue>(
    () => ({
      notifications: isAuthenticated ? notifications : [],
      unreadCount: isAuthenticated ? unreadCount : 0,
      loading: isAuthenticated ? loading : false,
      error: isAuthenticated ? error : null,
      socketStatus,
      refresh: loadNotifications,
      markAsRead,
      markAllAsRead,
    }),
    [
      isAuthenticated,
      notifications,
      unreadCount,
      loading,
      error,
      socketStatus,
      loadNotifications,
      markAsRead,
      markAllAsRead,
    ],
  );

  return (
    <NotificationsContext.Provider value={value}>{children}</NotificationsContext.Provider>
  );
}
