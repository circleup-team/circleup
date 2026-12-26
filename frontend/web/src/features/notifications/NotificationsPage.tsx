import { useState } from 'react';
import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  Spinner,
  useToast,
} from '../../components/ui/index.ts';
import { useNotifications } from './notificationsContext.ts';
import { resolveNotificationTarget } from './notificationTarget.ts';
import type { NotificationDto } from './types.ts';
import './notifications.css';
import { clockOptions } from '../../shared/preferences/index.ts';

export interface NotificationsPageProps {
  onNavigate: (path: string) => void;
}

export function NotificationsPage({ onNavigate }: NotificationsPageProps) {
  const {
    notifications,
    unreadCount,
    loading,
    error,
    socketStatus,
    total,
    hasMore,
    loadingMore,
    loadMore,
    refresh,
    markAsRead,
    markAllAsRead,
  } = useNotifications();
  const { showToast } = useToast();
  const [filter, setFilter] = useState<'all' | 'unread'>('all');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [markingAll, setMarkingAll] = useState(false);

  const visibleItems =
    filter === 'unread' ? notifications.filter((item) => !item.read) : notifications;

  async function handleLoadMore() {
    try {
      await loadMore();
    } catch {
      showToast({ tone: 'danger', title: 'Action failed', message: 'Could not load older notifications.' });
    }
  }

  async function handleMarkRead(item: NotificationDto) {
    setBusyId(item.id);
    try {
      await markAsRead(item.id);
    } catch {
      showToast({
        tone: 'danger',
        title: 'Action failed',
        message: 'Could not mark notification as read.',
      });
    } finally {
      setBusyId(null);
    }
  }

  async function handleMarkAllRead() {
    setMarkingAll(true);
    try {
      await markAllAsRead();
      showToast({
        tone: 'success',
        title: 'All caught up',
        message: 'All notifications marked as read.',
      });
    } catch {
      showToast({
        tone: 'danger',
        title: 'Action failed',
        message: 'Could not mark all notifications as read.',
      });
    } finally {
      setMarkingAll(false);
    }
  }

  return (
    <div className="cu-notif-stack">
      <Card
        title="Notifications"
        subtitle="Real-time group updates, invites, and activity delivered over WebSocket."
        actions={
          <div className="cu-notif-filters">
            <Badge tone={socketStatus === 'connected' ? 'success' : 'warning'}>
              {socketStatus === 'connected' ? 'Live connected' : `Stream: ${socketStatus}`}
            </Badge>
            <Button variant="secondary" size="sm" onClick={() => void refresh()}>
              Refresh
            </Button>
            <Button
              variant="primary"
              size="sm"
              disabled={unreadCount === 0}
              loading={markingAll}
              onClick={() => void handleMarkAllRead()}
            >
              Mark all read ({unreadCount})
            </Button>
          </div>
        }
      >
        <div className="cu-notif-toolbar">
          <div className="cu-notif-filters">
            <Button
              variant={filter === 'all' ? 'primary' : 'secondary'}
              size="sm"
              onClick={() => setFilter('all')}
            >
              All ({Math.max(total, notifications.length)})
            </Button>
            <Button
              variant={filter === 'unread' ? 'primary' : 'secondary'}
              size="sm"
              onClick={() => setFilter('unread')}
            >
              Unread ({unreadCount})
            </Button>
          </div>
        </div>
      </Card>

      {loading && notifications.length === 0 && (
        <Card>
          <Spinner size="md" label="Loading notifications..." />
        </Card>
      )}

      {error && (
        <Alert
          tone="danger"
          title="Could not load notifications"
          actions={
            <Button variant="secondary" size="sm" onClick={() => void refresh()}>
              Retry
            </Button>
          }
        >
          {error}
        </Alert>
      )}

      {!loading && visibleItems.length === 0 && (
        <Card>
          <EmptyState
            icon="N"
            title={filter === 'unread' ? 'No unread notifications' : 'No notifications yet'}
            description={
              filter === 'unread'
                ? 'Switch to All to review previously read updates.'
                : 'Group invites, member updates, and alerts will show up here in real time.'
            }
            action={
              filter === 'unread' ? (
                <Button variant="secondary" size="sm" onClick={() => setFilter('all')}>
                  Show all notifications
                </Button>
              ) : (
                <Button variant="secondary" size="sm" onClick={() => onNavigate('/groups')}>
                  Go to groups
                </Button>
              )
            }
          />
        </Card>
      )}

      {visibleItems.length > 0 && (
        <div className="cu-notif-page-list">
          {visibleItems.map((item) => {
            const target = resolveNotificationTarget(item);
            return (
              <div
                key={item.id}
                className={['cu-notif-item', !item.read ? 'cu-notif-item-unread' : '']
                  .filter(Boolean)
                  .join(' ')}
              >
                <div className="cu-notif-item-head">
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
                    <h3 className="cu-notif-item-title">{item.title}</h3>
                    <Badge tone="neutral">{item.notificationType}</Badge>
                    {!item.read && <Badge tone="accent">Unread</Badge>}
                  </div>
                </div>
                <p className="cu-notif-item-msg">{item.message}</p>
                <div className="cu-notif-item-meta">
                  <span>{new Date(item.createdAt).toLocaleString(undefined, clockOptions())}</span>
                  <div className="cu-notif-item-actions">
                    {target && (
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => onNavigate(target)}
                      >
                        {item.notificationType === 'CHAT_MESSAGE' ? 'Open chat' : 'Open group'}
                      </Button>
                    )}
                    {!item.read && (
                      <Button
                        variant="primary"
                        size="sm"
                        loading={busyId === item.id}
                        onClick={() => void handleMarkRead(item)}
                      >
                        Mark as read
                      </Button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {filter === 'all' && hasMore && (
        <Button variant="secondary" loading={loadingMore} onClick={() => void handleLoadMore()}>
          Show older notifications
        </Button>
      )}
    </div>
  );
}
