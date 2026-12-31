import { useCallback, useEffect, useMemo, useState } from 'react';
import { useOptionalRouter } from '../../app/routerContext.ts';
import { Alert, Badge, Button, Card, Modal, Spinner, useToast } from '../../components/ui/index.ts';
import { useAuth } from '../../shared/auth/index.ts';
import { buildDisplayNames, displayNameFor } from '../calls/callNames.ts';
import { useOptionalCalls } from '../calls/callsContext.ts';
import { useCallEntry } from '../calls/useCallEntry.ts';
import { callPath } from '../calls/callSignals.ts';
import { EventPlace } from './EventPlace.tsx';
import type { ActiveCallDto, CallType } from '../calls/types.ts';
import { createChatClient } from '../chat/chatClient.ts';
import { directChatPath } from '../chat/directChatNavigation.ts';
import { createGroupsClient } from '../groups/groupsClient.ts';
import type { GroupDto, GroupMemberDto, GroupRole } from '../groups/types.ts';
import { formatApiErrorMessage } from '../groups/validation.ts';
import {
  applyRsvpChange,
  canManageEvent,
  eventPhase,
  eventPlaceName,
  formatEventSchedule,
  formatStartsIn,
  isBeforeStart,
  isScheduledAndNotOver,
  parseEventNotice,
} from './eventLogic.ts';
import { EventFormModal } from './EventFormModal.tsx';
import { EventPhaseBadge } from './EventList.tsx';
import {
  AttendeesView,
  EventCallPanelView,
  RemindersPanelView,
  RsvpPanelView,
  type EventCallBusy,
} from './EventPanels.tsx';
import type { EventsClient } from './eventsClient.ts';
import {
  EventsApiError,
  type EffectiveEventRules,
  type EventDto,
  type ReminderDto,
  type RsvpDto,
  type RsvpResponse,
} from './types.ts';
import { useEventsClient } from './useEventsClient.ts';
import './events.css';
import { clockOptions } from '../../shared/preferences/index.ts';

export interface EventPageProps {
  eventId: string;
  onNavigate: (path: string) => void;
  client?: EventsClient;
}

const TICK_MS = 30_000;

function sortReminders(items: ReminderDto[]): ReminderDto[] {
  return [...items].sort((a, b) => Date.parse(a.remindAt) - Date.parse(b.remindAt));
}

/**
 * {@code /events/:eventId}: the event with RSVP (FR-EVT-04), who is coming (FR-EVT-07), reminders
 * (FR-EVT-05) and "call the group" (FR-EVT-06). The organiser and group owners and admins can also
 * edit, cancel and delete it (FR-EVT-02, FR-EVT-03).
 */
export function EventPage({ eventId, onNavigate, client: clientOverride }: EventPageProps) {
  const { authorizedFetch, apiBaseUrl, user } = useAuth();
  const { showToast } = useToast();
  const router = useOptionalRouter();
  const calls = useOptionalCalls();
  const callEntry = useCallEntry();
  const client = useEventsClient(clientOverride);
  const groupsClient = useMemo(() => createGroupsClient(authorizedFetch, apiBaseUrl), [authorizedFetch, apiBaseUrl]);

  const [event, setEvent] = useState<EventDto | null>(null);
  const [loadError, setLoadError] = useState<{ message: string; notFound: boolean } | null>(null);
  const [group, setGroup] = useState<GroupDto | null>(null);
  const [members, setMembers] = useState<GroupMemberDto[]>([]);
  /** Who the event is with, when it belongs to a personal chat instead of a group. */
  const [directWith, setDirectWith] = useState<string | null>(null);
  const [rsvps, setRsvps] = useState<RsvpDto[]>([]);
  const [reminders, setReminders] = useState<ReminderDto[]>([]);
  const [rules, setRules] = useState<EffectiveEventRules | null>(null);
  const [activeCall, setActiveCall] = useState<ActiveCallDto | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const [rsvpBusy, setRsvpBusy] = useState<RsvpResponse | 'withdraw' | null>(null);
  const [reminderBusy, setReminderBusy] = useState(false);
  const [callBusy, setCallBusy] = useState<EventCallBusy>(null);
  const [actionBusy, setActionBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [editOpen, setEditOpen] = useState(false);
  const [confirm, setConfirm] = useState<'cancel' | 'delete' | null>(null);
  const [eventNonce, setEventNonce] = useState(0);
  const [callNonce, setCallNonce] = useState(0);

  const groupId = event?.groupId ?? null;

  // Keep the phase (upcoming / happening / ended) current while the page is open.
  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), TICK_MS);
    return () => clearInterval(timer);
  }, []);

  const loadAnswers = useCallback(() => {
    client
      .listAnswers(eventId)
      .then((result) => setRsvps(result.items))
      .catch(() => undefined);
  }, [client, eventId]);

  const loadReminders = useCallback(() => {
    client
      .listReminders(eventId)
      .then((result) => setReminders(sortReminders(result.items)))
      .catch(() => undefined);
  }, [client, eventId]);

  // The event itself, its answers and its reminders.
  useEffect(() => {
    let cancelled = false;
    client
      .getEvent(eventId)
      .then((loaded) => {
        if (cancelled) return;
        setEvent(loaded);
        setLoadError(null);
      })
      .catch((err) => {
        if (cancelled) return;
        const notFound = err instanceof EventsApiError && err.status === 404;
        setLoadError({
          notFound,
          message: notFound
            ? "This event doesn't exist, or it's in a group you're not in."
            : formatApiErrorMessage(err, 'Unable to load the event.'),
        });
      });
    loadAnswers();
    loadReminders();
    return () => {
      cancelled = true;
    };
  }, [client, eventId, eventNonce, loadAnswers, loadReminders]);

  useEffect(() => {
    let cancelled = false;
    client
      .getEffectiveRules()
      .then((loaded) => {
        if (!cancelled) setRules(loaded);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [client]);

  // The group: its name, and who is an owner or admin.
  useEffect(() => {
    if (!groupId) return;
    let cancelled = false;
    groupsClient
      .getGroup(groupId)
      .then((loaded) => {
        if (!cancelled) setGroup(loaded);
      })
      .catch(async () => {
        const [chat, contacts] = await Promise.all([
          createChatClient(authorizedFetch, apiBaseUrl).getDirectChat(groupId),
          groupsClient.listContacts().catch(() => []),
        ]);
        if (cancelled) return;
        const name = contacts.find(({ userId }) => userId === chat.peerUserId)?.displayName ?? 'the other person';
        setDirectWith(name);
        setMembers([{ groupId, userId: chat.peerUserId, role: 'MEMBER', displayName: name, joinedAt: null }]);
      })
      .catch(() => undefined);
    groupsClient
      .listGroupMembers(groupId)
      .then((loaded) => {
        if (!cancelled) setMembers(loaded);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [groupsClient, groupId, authorizedFetch, apiBaseUrl]);

  // The group's call, if one is ringing or active.
  const callsClient = calls?.client ?? null;
  useEffect(() => {
    if (!group || !groupId || !callsClient) return;
    let cancelled = false;
    callsClient
      .getActiveCall(groupId)
      .then((call) => {
        if (!cancelled) setActiveCall(call);
      })
      .catch(() => {
        if (!cancelled) setActiveCall(null);
      });
    return () => {
      cancelled = true;
    };
  }, [callsClient, group, groupId, callNonce]);

  // Follow calls of this group and changes to this event on the notification stream.
  const subscribe = calls?.subscribe;
  const subscribeNotifications = calls?.subscribeNotifications;
  useEffect(() => {
    if (!subscribe || !groupId) return undefined;
    return subscribe((signal) => {
      const signalGroup = signal.kind === 'ringing' ? signal.call.groupId : signal.groupId;
      if (signalGroup === groupId) setCallNonce((n) => n + 1);
    });
  }, [subscribe, groupId]);
  useEffect(() => {
    if (!subscribeNotifications) return undefined;
    return subscribeNotifications((notification) => {
      const notice = parseEventNotice(notification);
      if (notice?.eventId === eventId && (notice.type === 'EVENT_UPDATED' || notice.type === 'EVENT_CANCELLED')) {
        setEventNonce((n) => n + 1);
      }
    });
  }, [subscribeNotifications, eventId]);

  const names = useMemo(
    () => buildDisplayNames(members, user ? { id: user.id, name: user.name } : null),
    [members, user],
  );
  const myRole: GroupRole | null = useMemo(() => {
    if (!user) return null;
    const me = members.find((m) => m.userId === user.id);
    if (me) return me.role;
    return group && group.ownerId === user.id ? 'OWNER' : null;
  }, [members, group, user]);

  if (loadError) {
    return (
      <Card
        title={loadError.notFound ? 'Event not found' : 'Event unavailable'}
        actions={
          <Button variant="secondary" size="sm" onClick={() => onNavigate('/events')}>
            All events
          </Button>
        }
      >
        <Alert tone={loadError.notFound ? 'warning' : 'danger'} title="Could not open the event">
          {loadError.message}
        </Alert>
      </Card>
    );
  }

  if (!event) {
    return (
      <Card>
        <Spinner size="md" label="Loading event..." />
      </Card>
    );
  }

  const phase = eventPhase(event, nowMs);
  const isManager = canManageEvent(event, user?.id, myRole);
  const beforeStart = isBeforeStart(event, nowMs);
  const notOver = isScheduledAndNotOver(event, nowMs);
  const organiserName = displayNameFor(event.createdBy, names, user?.id);
  const chatPath = directWith ? directChatPath(event.groupId) : `/groups/${encodeURIComponent(event.groupId)}`;
  const startsIn = phase === 'upcoming' ? formatStartsIn(event.startsAt, nowMs) : '';

  async function handleAnswer(response: RsvpResponse) {
    setRsvpBusy(response);
    try {
      setEvent(await client.answer(eventId, response));
      loadAnswers();
    } catch (err) {
      showToast({ tone: 'danger', title: 'Could not save your answer', message: formatApiErrorMessage(err, 'Try again.') });
      setEventNonce((n) => n + 1);
    } finally {
      setRsvpBusy(null);
    }
  }

  async function handleWithdraw() {
    setRsvpBusy('withdraw');
    try {
      await client.withdrawAnswer(eventId);
      setEvent((prev) =>
        prev ? { ...prev, myRsvp: null, rsvpCounts: applyRsvpChange(prev.rsvpCounts, prev.myRsvp, null) } : prev,
      );
      loadAnswers();
    } catch (err) {
      showToast({ tone: 'danger', title: 'Could not clear your answer', message: formatApiErrorMessage(err, 'Try again.') });
    } finally {
      setRsvpBusy(null);
    }
  }

  async function handleAddReminder(offsetMinutes: number) {
    setReminderBusy(true);
    try {
      const added = await client.addReminder(eventId, offsetMinutes);
      setReminders((prev) => sortReminders([...prev, added]));
    } catch (err) {
      showToast({ tone: 'danger', title: 'Could not add the reminder', message: formatApiErrorMessage(err, 'Try again.') });
    } finally {
      setReminderBusy(false);
    }
  }

  async function handleRemoveReminder(reminderId: string) {
    setReminderBusy(true);
    try {
      await client.deleteReminder(eventId, reminderId);
      setReminders((prev) => prev.filter((r) => r.reminderId !== reminderId));
    } catch (err) {
      showToast({ tone: 'danger', title: 'Could not remove the reminder', message: formatApiErrorMessage(err, 'Try again.') });
      loadReminders();
    } finally {
      setReminderBusy(false);
    }
  }

  async function handleCall(type: CallType) {
    if (callEntry.inCall) {
      callEntry.returnToCall();
      return;
    }
    setCallBusy(type);
    try {
      const result = await client.callGroup(eventId, 'CALL', type);
      if (result.call) {
        if (calls) {
          calls.openCall(result.call.callId, { autoJoin: true });
        } else {
          onNavigate(callPath(result.call.callId));
        }
      }
    } catch (err) {
      if (err instanceof EventsApiError && err.status === 409 && /call in progress/i.test(err.message)) {
        showToast({ tone: 'info', title: 'Call already in progress', message: 'This group already has a call. Join it instead.' });
        setCallNonce((n) => n + 1);
      } else {
        showToast({ tone: 'danger', title: 'Could not call the group', message: formatApiErrorMessage(err, 'Try again.') });
      }
    } finally {
      setCallBusy(null);
    }
  }

  async function handleNotify() {
    setCallBusy('NOTIFY');
    try {
      const result = await client.callGroup(eventId, 'NOTIFY');
      const count = result.notifiedCount ?? 0;
      showToast({
        tone: 'success',
        title: 'Members notified',
        message: count === 1 ? '1 member was told to join now.' : `${count} members were told to join now.`,
      });
    } catch (err) {
      showToast({ tone: 'danger', title: 'Could not notify the group', message: formatApiErrorMessage(err, 'Try again.') });
    } finally {
      setCallBusy(null);
    }
  }

  async function handleConfirm() {
    if (!confirm) return;
    setActionBusy(true);
    setActionError(null);
    try {
      if (confirm === 'cancel') {
        setEvent(await client.cancelEvent(eventId));
        loadReminders();
        showToast({ tone: 'info', title: 'Event cancelled', message: 'Everyone has been told.' });
        setConfirm(null);
      } else {
        await client.deleteEvent(eventId);
        showToast({ tone: 'info', title: 'Event deleted', message: `"${event!.title}" was deleted.` });
        setConfirm(null);
        if (router) router.back(chatPath);
        else onNavigate(chatPath);
      }
    } catch (err) {
      setConfirm(null);
      setActionError(formatApiErrorMessage(err, confirm === 'cancel' ? 'Unable to cancel the event.' : 'Unable to delete the event.'));
      setEventNonce((n) => n + 1);
    } finally {
      setActionBusy(false);
    }
  }

  const rsvpClosedReason =
    phase === 'cancelled'
      ? 'This event was cancelled.'
      : phase === 'upcoming'
        ? undefined
        : 'Answers closed when the event started.';

  return (
    <div className="cu-events-stack">
      <Card
        title={event.title}
        subtitle={group ? `in ${group.name}` : directWith ? `with ${directWith}` : undefined}
        actions={
          <div className="cu-events-actions">
            <Button variant="ghost" size="sm" onClick={() => onNavigate(chatPath)}>
              {directWith ? 'Chat' : 'Group'}
            </Button>
            {isManager && beforeStart && (
              <Button variant="secondary" size="sm" onClick={() => setEditOpen(true)}>
                Edit
              </Button>
            )}
            {isManager && notOver && (
              <Button variant="secondary" size="sm" onClick={() => setConfirm('cancel')}>
                Cancel event
              </Button>
            )}
            {isManager && (
              <Button variant="danger" size="sm" onClick={() => setConfirm('delete')}>
                Delete
              </Button>
            )}
          </div>
        }
      >
        <div className="cu-events-stack-tight">
          <div className="cu-event-badges">
            <EventPhaseBadge phase={phase} />
            {phase === 'upcoming' && startsIn && <Badge tone="accent">Starts {startsIn}</Badge>}
            {isManager && <Badge tone="neutral">{event.createdBy === user?.id ? 'You organise this' : 'You can manage this'}</Badge>}
          </div>
          {phase === 'cancelled' && (
            <Alert tone="warning" title="Cancelled">
              This event was called off{event.cancelledAt ? ` on ${new Date(event.cancelledAt).toLocaleString(undefined, clockOptions())}` : ''}.
            </Alert>
          )}
          <dl className="cu-event-details">
            <dt>When</dt>
            <dd>{formatEventSchedule(event)}</dd>
            {eventPlaceName(event) && (
              <>
                <dt>Where</dt>
                <dd>
                  <EventPlace event={event} />
                </dd>
              </>
            )}
            <dt>Organiser</dt>
            <dd>{organiserName}</dd>
          </dl>
          {event.description && <p className="cu-event-description">{event.description}</p>}
          {actionError && (
            <Alert tone="danger" title="Action failed" onDismiss={() => setActionError(null)}>
              {actionError}
            </Alert>
          )}
        </div>
      </Card>

      <div className="cu-event-grid">
        <div className="cu-events-stack">
          <Card title="Are you going?">
            <RsvpPanelView
              myRsvp={event.myRsvp}
              counts={event.rsvpCounts}
              open={beforeStart}
              closedReason={rsvpClosedReason}
              busy={rsvpBusy}
              onAnswer={(r) => void handleAnswer(r)}
              onWithdraw={() => void handleWithdraw()}
            />
          </Card>
          <Card title="Who's coming">
            <AttendeesView rsvps={rsvps} names={names} selfId={user?.id} organiserId={event.createdBy} />
          </Card>
        </div>

        <div className="cu-events-stack">
          {!directWith && (
            <Card title="Call the group">
              <EventCallPanelView
                isManager={isManager}
                callable={notOver}
                activeCall={activeCall}
                busy={callBusy}
                inCall={callEntry.inCall}
                onReturnToCall={callEntry.returnToCall}
                onCall={(type) => void handleCall(type)}
                onNotify={() => void handleNotify()}
                onJoin={(callId) =>
                  callEntry.guard(() =>
                    calls ? calls.openCall(callId, { autoJoin: true }) : onNavigate(callPath(callId)),
                  )
                }
              />
            </Card>
          )}
          <Card title="Reminders">
            <RemindersPanelView
              key={reminders.map((r) => r.reminderId).join(',')}
              reminders={reminders}
              canEdit={isManager && beforeStart}
              maxReminders={rules ? rules.maxRemindersPerEvent : null}
              startsAt={event.startsAt}
              busy={reminderBusy}
              onAdd={(offset) => void handleAddReminder(offset)}
              onRemove={(id) => void handleRemoveReminder(id)}
              nowMs={nowMs}
            />
          </Card>
        </div>
      </div>

      <EventFormModal
        open={editOpen}
        onClose={() => setEditOpen(false)}
        client={client}
        mode="edit"
        initialEvent={event}
        onSaved={(saved) => {
          setEvent(saved);
          loadReminders();
        }}
      />

      <Modal
        open={confirm !== null}
        onClose={() => setConfirm(null)}
        title={confirm === 'delete' ? 'Delete event' : 'Cancel event'}
        subtitle={
          confirm === 'delete'
            ? 'The event, its answers and its reminders are removed for everyone.'
            : 'The event stays listed as cancelled. Pending reminders are dropped.'
        }
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirm(null)} disabled={actionBusy}>
              Keep it
            </Button>
            <Button variant="danger" loading={actionBusy} onClick={() => void handleConfirm()}>
              {confirm === 'delete' ? 'Delete event' : 'Cancel event'}
            </Button>
          </>
        }
      >
        <p className="cu-events-muted">
          {confirm === 'delete' && phase !== 'upcoming' && phase !== 'live'
            ? `Delete "${event.title}"?`
            : `Everyone is told that "${event.title}" is cancelled.`}
        </p>
      </Modal>
    </div>
  );
}
