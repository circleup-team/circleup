import type { ApiErrorPayload } from '../../shared/auth/index.ts';
import {
  NotificationsApiError,
  type MarkAllReadResponseDto,
  type NotificationDto,
  type PagedNotificationsDto,
  type UnreadCountResponseDto,
} from './types.ts';

export type AuthorizedFetch = (pathOrUrl: string, init?: RequestInit) => Promise<Response>;

/**
 * Resolves the APISIX gateway root without any trailing {@code /api/v1} suffix.
 */
export function resolveNotificationsGatewayRoot(apiBaseUrl: string): string {
  return apiBaseUrl.trim().replace(/\/+$/, '').replace(/\/api\/v1$/i, '');
}

async function parseJsonOrThrow<T>(response: Response, fallbackMessage: string): Promise<T> {
  if (response.ok) {
    if (response.status === 204) {
      return undefined as T;
    }
    return (await response.json()) as T;
  }

  let payload: ApiErrorPayload | null = null;
  try {
    payload = (await response.json()) as ApiErrorPayload;
  } catch {
    payload = null;
  }

  throw new NotificationsApiError({
    status: payload?.status ?? response.status,
    error: payload?.error ?? response.statusText ?? 'ERROR',
    message: payload?.message || fallbackMessage,
    path: payload?.path,
  });
}

export interface ListNotificationsParams {
  page?: number;
  size?: number;
  unreadOnly?: boolean;
}

export interface NotificationsClient {
  listNotifications(params?: ListNotificationsParams): Promise<PagedNotificationsDto>;
  getUnreadCount(): Promise<number>;
  markAsRead(notificationId: string): Promise<NotificationDto>;
  markAllAsRead(): Promise<number>;
}

export function createNotificationsClient(
  authorizedFetch: AuthorizedFetch,
  apiBaseUrl: string,
): NotificationsClient {
  const root = resolveNotificationsGatewayRoot(apiBaseUrl);

  return {
    async listNotifications(params = {}) {
      const searchParams = new URLSearchParams();
      searchParams.set('page', String(params.page ?? 0));
      searchParams.set('size', String(params.size ?? 25));
      if (params.unreadOnly) {
        searchParams.set('unreadOnly', 'true');
      }
      const response = await authorizedFetch(`${root}/api/v1/notifications?${searchParams.toString()}`);
      return parseJsonOrThrow<PagedNotificationsDto>(
        response,
        'Unable to load notifications.',
      );
    },

    async getUnreadCount() {
      const response = await authorizedFetch(`${root}/api/v1/notifications/unread-count`);
      const body = await parseJsonOrThrow<UnreadCountResponseDto>(
        response,
        'Unable to load unread notification count.',
      );
      return body.unreadCount;
    },

    async markAsRead(notificationId) {
      const response = await authorizedFetch(
        `${root}/api/v1/notifications/${encodeURIComponent(notificationId)}/read`,
        { method: 'POST' },
      );
      return parseJsonOrThrow<NotificationDto>(
        response,
        'Unable to mark notification as read.',
      );
    },

    async markAllAsRead() {
      const response = await authorizedFetch(`${root}/api/v1/notifications/read-all`, {
        method: 'POST',
      });
      const body = await parseJsonOrThrow<MarkAllReadResponseDto>(
        response,
        'Unable to mark all notifications as read.',
      );
      return body.updatedCount;
    },
  };
}
