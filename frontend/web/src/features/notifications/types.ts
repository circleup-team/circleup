import type { ApiErrorPayload } from '../../shared/auth/index.ts';

export interface NotificationDto {
  id: string;
  userId: string;
  groupId: string | null;
  notificationType: string;
  title: string;
  message: string;
  data: Record<string, unknown>;
  read: boolean;
  createdAt: string;
}

export interface PagedNotificationsDto {
  content: NotificationDto[];
  page: number;
  size: number;
  totalElements: number;
  totalPages: number;
  last: boolean;
}

export interface UnreadCountResponseDto {
  unreadCount: number;
}

export interface MarkAllReadResponseDto {
  updatedCount: number;
}

export type NotificationSocketStatus = 'disconnected' | 'connecting' | 'connected' | 'reconnecting';

export class NotificationsApiError extends Error {
  readonly status: number;
  readonly error: string;
  readonly path?: string;

  constructor(payload: ApiErrorPayload) {
    super(payload.message || 'Notification request failed');
    this.name = 'NotificationsApiError';
    this.status = payload.status;
    this.error = payload.error;
    this.path = payload.path;
  }
}
