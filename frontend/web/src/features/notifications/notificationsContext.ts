import { createContext, useContext } from 'react';
import type { NotificationDto, NotificationSocketStatus } from './types.ts';

export interface NotificationsContextValue {
  notifications: readonly NotificationDto[];
  unreadCount: number;
  loading: boolean;
  error: string | null;
  socketStatus: NotificationSocketStatus;
  refresh: () => Promise<void>;
  markAsRead: (notificationId: string) => Promise<void>;
  markAllAsRead: () => Promise<void>;
}

export const NotificationsContext = createContext<NotificationsContextValue | null>(null);

export function useNotifications(): NotificationsContextValue {
  const ctx = useContext(NotificationsContext);
  if (!ctx) {
    throw new Error('useNotifications must be used inside NotificationsProvider');
  }
  return ctx;
}
