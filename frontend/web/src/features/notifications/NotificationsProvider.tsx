import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useAuth } from '../../shared/auth/index.ts';
import { createNotificationsClient } from './notificationsClient.ts';
import { NotificationsContext, type NotificationsContextValue } from './notificationsContext.ts';
import type { NotificationDto } from './types.ts';
import {
  mergeAndDeduplicateNotifications,
  useNotificationsSocket,
} from './useNotificationsSocket.ts';

const PAGE_SIZE = 50;

export interface NotificationsProviderProps {
  children: ReactNode;
  enableSocket?: boolean;
}

export function NotificationsProvider({
  children,
  enableSocket = true,
}: NotificationsProviderProps) {
  const { authorizedFetch, apiBaseUrl, isAuthenticated, user, session, refreshSession } = useAuth();
  const userId = user?.id;
  const client = useMemo(
    () => createNotificationsClient(authorizedFetch, apiBaseUrl),
    [authorizedFetch, apiBaseUrl],
  );

  const [notifications, setNotifications] = useState<NotificationDto[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [total, setTotal] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);

  const sessionRef = useRef(session);
  const listRef = useRef<NotificationDto[]>([]);
  const pagesRef = useRef(0);
  const loadingMoreRef = useRef(false);
  const userRef = useRef(userId);

  /** The ref is what the next action reads: state is only up to date after a render. */
  const update = useCallback((next: NotificationDto[]) => {
    listRef.current = next;
    setNotifications(next);
  }, []);

  useEffect(() => {
    userRef.current = userId;
  }, [userId]);

  useEffect(() => {
    sessionRef.current = session;
  }, [session]);

  const loadNotifications = useCallback(async () => {
    if (!isAuthenticated || !userId) return;
    setLoading(true);
    try {
      // The unread ones on their own as well: they may be older than the first page.
      const [page, unread, serverUnreadCount] = await Promise.all([
        client.listNotifications({ page: 0, size: PAGE_SIZE }),
        client.listNotifications({ page: 0, size: PAGE_SIZE, unreadOnly: true }),
        client.getUnreadCount(),
      ]);
      if (userRef.current !== userId) return;
      update(mergeAndDeduplicateNotifications(listRef.current, [...page.content, ...unread.content]));
      pagesRef.current = Math.max(pagesRef.current, 1);
      setTotal(page.totalElements);
      setHasMore(page.totalPages > pagesRef.current);
      setUnreadCount(serverUnreadCount);
      setError(null);
    } catch (err) {
      if (userRef.current !== userId) return;
      setError(err instanceof Error ? err.message : 'Unable to load notifications.');
    } finally {
      if (userRef.current === userId) setLoading(false);
    }
  }, [client, isAuthenticated, update, userId]);

  useEffect(() => {
    // Nothing of the user before stays.
    listRef.current = [];
    pagesRef.current = 0;
    if (!isAuthenticated || !userId) return;
    const timer = window.setTimeout(() => {
      update([]);
      void loadNotifications();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [isAuthenticated, loadNotifications, update, userId]);

  const loadMore = useCallback(async () => {
    if (loadingMoreRef.current || pagesRef.current === 0) return;
    const startedFor = userRef.current;
    loadingMoreRef.current = true;
    setLoadingMore(true);
    try {
      const page = await client.listNotifications({ page: pagesRef.current, size: PAGE_SIZE });
      if (userRef.current !== startedFor) return;
      pagesRef.current += 1;
      update(mergeAndDeduplicateNotifications(listRef.current, page.content));
      setTotal(page.totalElements);
      setHasMore(page.totalPages > pagesRef.current);
    } finally {
      loadingMoreRef.current = false;
      setLoadingMore(false);
    }
  }, [client, update]);

  const handleIncomingNotification = useCallback((incoming: NotificationDto) => {
    const alreadySeen = listRef.current.some((item) => item.id === incoming.id);
    update(mergeAndDeduplicateNotifications(listRef.current, [incoming]));
    if (alreadySeen) return;
    setTotal((count) => count + 1);
    if (!incoming.read) setUnreadCount((count) => count + 1);
  }, [update]);

  const getSession = useCallback(() => sessionRef.current, []);

  const { status: socketStatus } = useNotificationsSocket({
    enabled: enableSocket && isAuthenticated,
    apiBaseUrl,
    userId,
    getSession,
    refreshSession,
    onNotification: handleIncomingNotification,
    onReconnectOpen: () => {
      void loadNotifications();
    },
  });

  const markAsRead = useCallback(
    async (notificationId: string) => {
      const wasUnread = listRef.current.some((item) => item.id === notificationId && !item.read);
      update(listRef.current.map((item) => (item.id === notificationId ? { ...item, read: true } : item)));
      if (wasUnread) {
        setUnreadCount((count) => Math.max(0, count - 1));
      }

      try {
        const updated = await client.markAsRead(notificationId);
        update(mergeAndDeduplicateNotifications(listRef.current, [updated]));
      } catch (err) {
        // The server's word counts, and a merge would keep it read.
        update(listRef.current.map((item) => (item.id === notificationId ? { ...item, read: !wasUnread } : item)));
        await loadNotifications();
        throw err;
      }
      // More than one page is unread: get the ones that come next.
      if (wasUnread && !listRef.current.some((item) => !item.read)) await loadNotifications();
    },
    [client, loadNotifications, update],
  );

  const markAllAsRead = useCallback(async () => {
    const before = listRef.current;
    update(before.map((item) => ({ ...item, read: true })));
    setUnreadCount(0);
    try {
      await client.markAllAsRead();
    } catch (err) {
      const unread = new Set(before.filter((item) => !item.read).map((item) => item.id));
      update(listRef.current.map((item) => (unread.has(item.id) ? { ...item, read: false } : item)));
      await loadNotifications();
      throw err;
    }
  }, [client, loadNotifications, update]);

  const value = useMemo<NotificationsContextValue>(
    () => ({
      notifications: isAuthenticated ? notifications : [],
      unreadCount: isAuthenticated ? unreadCount : 0,
      loading: isAuthenticated ? loading : false,
      error: isAuthenticated ? error : null,
      socketStatus,
      total: isAuthenticated ? total : 0,
      hasMore: isAuthenticated && hasMore,
      loadingMore,
      loadMore,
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
      total,
      hasMore,
      loadingMore,
      loadMore,
      loadNotifications,
      markAsRead,
      markAllAsRead,
    ],
  );

  return (
    <NotificationsContext.Provider value={value}>{children}</NotificationsContext.Provider>
  );
}
