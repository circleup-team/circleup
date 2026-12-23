import { useEffect, useRef, useState } from 'react';
import { Badge, Button, Spinner, useToast } from '../../components/ui/index.ts';
import { useNotifications } from './notificationsContext.ts';
import type { NotificationDto } from './types.ts';
import './notifications.css';

export interface NotificationBellProps {
  onNavigate: (path: string) => void;
}

function resolveNotificationTarget(item: NotificationDto): string | null {
  const dataGroupId = typeof item.data?.groupId === 'string' ? item.data.groupId : null;
  const targetGroupId = item.groupId ?? dataGroupId;
  if (targetGroupId) {
    return `/groups/${encodeURIComponent(targetGroupId)}`;
  }
  return null;
}

export function NotificationBell({ onNavigate }: NotificationBellProps) {
  const {
    notifications,
    unreadCount,
    loading,
    socketStatus,
    markAsRead,
    markAllAsRead,
  } = useNotifications();
  const { showToast } = useToast();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setOpen(false);
      }
    }

    function handlePointerDown(event: MouseEvent) {
      if (wrapRef.current && !wrapRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    }

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('mousedown', handlePointerDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('mousedown', handlePointerDown);
    };
  }, [open]);

  async function handleOpenItem(item: NotificationDto) {
    if (!item.read) {
      try {
        await markAsRead(item.id);
      } catch {
        // Already surfaced on retry/refresh.
      }
    }
    const target = resolveNotificationTarget(item);
    setOpen(false);
    if (target) {
      onNavigate(target);
    } else {
      onNavigate('/notifications');
    }
  }

  async function handleMarkAllRead() {
    setBusy(true);
    try {
      await markAllAsRead();
    } catch {
      showToast({
        tone: 'danger',
        title: 'Update failed',
        message: 'Could not mark all notifications as read.',
      });
    } finally {
      setBusy(false);
    }
  }

  const badgeText = unreadCount > 99 ? '99+' : String(unreadCount);
  const previewItems = notifications.slice(0, 6);

  return (
    <div className="cu-notif-bell-wrap" ref={wrapRef}>
      <button
        type="button"
        className="cu-notif-bell-btn"
        aria-label={
          unreadCount > 0
            ? `Notifications, ${unreadCount} unread`
            : 'Notifications'
        }
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => setOpen((prev) => !prev)}
      >
        <svg
          width="18"
          height="18"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" />
          <path d="M13.73 21a2 2 0 0 1-3.46 0" />
        </svg>
        {unreadCount > 0 && (
          <span className="cu-notif-badge" aria-hidden="true">
            {badgeText}
          </span>
        )}
      </button>

      {open && (
        <div
          className="cu-notif-popover"
          role="dialog"
          aria-label="Recent notifications"
        >
          <div className="cu-notif-popover-header">
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <h2 className="cu-notif-popover-title">Notifications</h2>
              <Badge tone={socketStatus === 'connected' ? 'success' : 'neutral'}>
                {socketStatus === 'connected' ? 'Live' : socketStatus}
              </Badge>
            </div>
            {unreadCount > 0 && (
              <Button
                variant="ghost"
                size="sm"
                loading={busy}
                onClick={() => void handleMarkAllRead()}
              >
                Mark all read
              </Button>
            )}
          </div>

          <div className="cu-notif-popover-list">
            {loading && previewItems.length === 0 && (
              <div style={{ padding: 18 }}>
                <Spinner size="sm" label="Loading notifications..." />
              </div>
            )}

            {!loading && previewItems.length === 0 && (
              <div style={{ padding: 18, fontSize: '0.88rem', color: 'var(--text)' }}>
                You are all caught up. New group invites and updates will appear here live.
              </div>
            )}

            {previewItems.map((item) => (
              <div
                key={item.id}
                className={['cu-notif-item', !item.read ? 'cu-notif-item-unread' : '']
                  .filter(Boolean)
                  .join(' ')}
              >
                <div className="cu-notif-item-head">
                  <p className="cu-notif-item-title">{item.title}</p>
                  {!item.read && <Badge tone="accent">New</Badge>}
                </div>
                <p className="cu-notif-item-msg">{item.message}</p>
                <div className="cu-notif-item-meta">
                  <span>{new Date(item.createdAt).toLocaleString()}</span>
                  <div style={{ display: 'flex', gap: 6 }}>
                    {!item.read && (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => void markAsRead(item.id)}
                      >
                        Mark read
                      </Button>
                    )}
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => void handleOpenItem(item)}
                    >
                      Open
                    </Button>
                  </div>
                </div>
              </div>
            ))}
          </div>

          <div className="cu-notif-popover-footer">
            <span style={{ fontSize: '0.78rem', color: 'var(--text)' }}>
              {unreadCount} unread
            </span>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                setOpen(false);
                onNavigate('/notifications');
              }}
            >
              View all notifications
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
