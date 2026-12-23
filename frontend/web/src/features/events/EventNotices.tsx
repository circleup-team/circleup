import { useEffect, useState } from 'react';
import { Button, useToast } from '../../components/ui/index.ts';
import { useAuth } from '../../shared/auth/index.ts';
import { useOptionalCalls } from '../calls/callsContext.ts';
import { resolveEventsApiRoot } from './eventsClient.ts';
import { eventPath, parseEventNotice, type EventNotice } from './eventLogic.ts';
import './events.css';

export interface EventJoinNowViewProps {
  notice: EventNotice;
  onOpen: () => void;
  onDismiss: () => void;
}

/** The "join now" prompt of an event the organiser called the group to (FR-EVT-06, NOTIFY). */
export function EventJoinNowView({ notice, onOpen, onDismiss }: EventJoinNowViewProps) {
  return (
    <div className="cu-event-join-now" role="alertdialog" aria-label="Event starting" data-event-id={notice.eventId}>
      <div className="cu-event-join-now-text">
        <strong>{notice.eventTitle ?? notice.title}</strong>
        <span>{notice.message || 'The organiser is calling everyone to join now.'}</span>
      </div>
      <div className="cu-events-actions">
        <Button variant="ghost" size="sm" onClick={onDismiss}>
          Dismiss
        </Button>
        <Button variant="primary" size="sm" onClick={onOpen}>
          Open event
        </Button>
      </div>
    </div>
  );
}

export interface EventNoticesProps {
  onNavigate: (path: string) => void;
}

/**
 * Shows event notifications as they arrive on the notification stream: a "join now" prompt when
 * the organiser calls the group without a call, and a toast for reminders and for new, changed and
 * cancelled events. Renders nothing outside a CallsProvider.
 */
export function EventNotices({ onNavigate }: EventNoticesProps) {
  const calls = useOptionalCalls();
  const { showToast } = useToast();
  const { authorizedFetch, apiBaseUrl, isAuthenticated } = useAuth();
  const [joinNow, setJoinNow] = useState<EventNotice | null>(null);

  const subscribeNotifications = calls?.subscribeNotifications;
  useEffect(() => {
    if (!subscribeNotifications) return undefined;
    return subscribeNotifications((notification) => {
      const notice = parseEventNotice(notification);
      if (!notice) return;
      if (notice.type === 'EVENT_CALL') {
        setJoinNow(notice);
        return;
      }
      showToast({
        tone: notice.type === 'EVENT_CANCELLED' ? 'warning' : 'info',
        title: notice.title,
        message: notice.message || notice.eventTitle || 'An event changed.',
        durationMs: notice.type === 'EVENT_REMINDER' ? 10_000 : undefined,
      });
    });
  }, [subscribeNotifications, showToast]);

  if (!joinNow || !isAuthenticated) {
    return null;
  }

  const markRead = () => {
    if (!joinNow.notificationId) return;
    const root = resolveEventsApiRoot(apiBaseUrl);
    authorizedFetch(`${root}/notifications/${encodeURIComponent(joinNow.notificationId)}/read`, { method: 'POST' }).catch(
      () => undefined,
    );
  };

  return (
    <EventJoinNowView
      notice={joinNow}
      onOpen={() => {
        markRead();
        setJoinNow(null);
        onNavigate(eventPath(joinNow.eventId));
      }}
      onDismiss={() => {
        markRead();
        setJoinNow(null);
      }}
    />
  );
}
