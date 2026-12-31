import { useId, useState } from 'react';
import { Badge, Button } from '../../components/ui/index.ts';
import { displayNameFor, initialsFor } from '../calls/callNames.ts';
import type { ActiveCallDto, CallType } from '../calls/types.ts';
import {
  describeRsvpCounts,
  formatReminderOffset,
  MAX_REMINDER_OFFSET_MINUTES,
  REMINDER_PRESETS,
  reminderOffsetError,
  RSVP_OPTIONS,
  rsvpLabel,
  toOffsetMinutes,
  type ReminderUnit,
} from './eventLogic.ts';
import type { ReminderDto, RsvpCounts, RsvpDto, RsvpResponse } from './types.ts';
import './events.css';
import { clockOptions } from '../../shared/preferences/index.ts';

// ---------- RSVP ----------

export interface RsvpPanelViewProps {
  myRsvp: RsvpResponse | null;
  counts: RsvpCounts;
  /** Answers close when the event starts or is cancelled. */
  open: boolean;
  closedReason?: string;
  /** The answer being saved, or {@code 'withdraw'}. */
  busy?: RsvpResponse | 'withdraw' | null;
  onAnswer: (response: RsvpResponse) => void;
  onWithdraw: () => void;
}

/** Going / Maybe / Can't go, with the counts (FR-EVT-04, FR-EVT-07). */
export function RsvpPanelView({ myRsvp, counts, open, closedReason, busy = null, onAnswer, onWithdraw }: RsvpPanelViewProps) {
  return (
    <div className="cu-events-stack-tight">
      <div className="cu-event-rsvp-buttons" role="group" aria-label="Are you going?">
        {RSVP_OPTIONS.map((option) => {
          const selected = myRsvp === option;
          return (
            <Button
              key={option}
              variant={selected ? 'primary' : 'secondary'}
              size="sm"
              aria-pressed={selected}
              loading={busy === option}
              disabled={!open || busy !== null}
              onClick={() => {
                if (!selected) onAnswer(option);
              }}
            >
              {rsvpLabel(option)}
            </Button>
          );
        })}
        {myRsvp && open && (
          <Button variant="ghost" size="sm" loading={busy === 'withdraw'} disabled={busy !== null} onClick={onWithdraw}>
            Clear answer
          </Button>
        )}
      </div>
      <p className="cu-events-muted">
        {!open && closedReason
          ? closedReason
          : myRsvp
            ? `You answered ${rsvpLabel(myRsvp)}.`
            : "You haven't answered yet."}
      </p>
      <div className="cu-event-counts" aria-label="Answers">
        <span className="cu-event-count">
          <strong>{counts.going}</strong> going
        </span>
        <span className="cu-event-count">
          <strong>{counts.maybe}</strong> maybe
        </span>
        <span className="cu-event-count">
          <strong>{counts.notGoing}</strong> can't go
        </span>
      </div>
    </div>
  );
}

export interface AttendeesViewProps {
  rsvps: readonly RsvpDto[];
  names: ReadonlyMap<string, string>;
  selfId?: string | null;
  organiserId?: string | null;
}

/** Who answered, grouped by answer. */
export function AttendeesView({ rsvps, names, selfId, organiserId }: AttendeesViewProps) {
  if (rsvps.length === 0) {
    return <p className="cu-events-muted">No one has answered yet.</p>;
  }
  return (
    <div className="cu-events-stack-tight">
      {RSVP_OPTIONS.map((option) => {
        const people = rsvps.filter((r) => r.response === option);
        if (people.length === 0) return null;
        return (
          <section key={option} className="cu-event-attendee-group" aria-label={rsvpLabel(option)}>
            <h4 className="cu-event-attendee-heading">
              {rsvpLabel(option)} · {people.length}
            </h4>
            <ul className="cu-event-attendees">
              {people.map((rsvp) => {
                const name = displayNameFor(rsvp.userId, names, selfId);
                return (
                  <li key={rsvp.userId} className="cu-event-attendee">
                    <span className="cu-event-avatar" aria-hidden="true">
                      {initialsFor(name)}
                    </span>
                    <span>{name}</span>
                    {rsvp.userId === organiserId && <Badge tone="accent">Organiser</Badge>}
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
      <p className="cu-events-muted">{describeRsvpCounts(countOf(rsvps))}</p>
    </div>
  );
}

function countOf(rsvps: readonly RsvpDto[]): RsvpCounts {
  return {
    going: rsvps.filter((r) => r.response === 'GOING').length,
    maybe: rsvps.filter((r) => r.response === 'MAYBE').length,
    notGoing: rsvps.filter((r) => r.response === 'NOT_GOING').length,
  };
}

// ---------- Reminders ----------

export interface RemindersPanelViewProps {
  reminders: readonly ReminderDto[];
  /** Organiser, owner or admin, before the start. */
  canEdit: boolean;
  /** R-EVT-3; 0 turns reminders off; null while unknown. */
  maxReminders: number | null;
  startsAt: string;
  busy?: boolean;
  onAdd: (offsetMinutes: number) => void;
  onRemove: (reminderId: string) => void;
  nowMs: number;
}

const CUSTOM = 'custom';

/** The event's reminders, and for organisers a way to add or remove them (FR-EVT-05). */
export function RemindersPanelView({
  reminders,
  canEdit,
  maxReminders,
  startsAt,
  busy = false,
  onAdd,
  onRemove,
  nowMs,
}: RemindersPanelViewProps) {
  const selectId = useId();
  const amountId = useId();
  const unitId = useId();
  const existing = reminders.map((r) => r.offsetMinutes);
  const firstFree = REMINDER_PRESETS.find((p) => reminderOffsetError(p, startsAt, existing, nowMs) === null);
  const [choice, setChoice] = useState<string>(firstFree !== undefined ? String(firstFree) : CUSTOM);
  const [amount, setAmount] = useState('1');
  const [unit, setUnit] = useState<ReminderUnit>('hours');

  const remindersOff = maxReminders === 0;
  const full = maxReminders !== null && maxReminders > 0 && reminders.length >= maxReminders;

  const offset =
    choice === CUSTOM ? (amount.trim() === '' ? Number.NaN : toOffsetMinutes(Number(amount), unit)) : Number(choice);
  const offsetError = Number.isFinite(offset)
    ? reminderOffsetError(offset, startsAt, existing, nowMs)
    : 'Enter how long before the start.';

  return (
    <div className="cu-events-stack-tight">
      {reminders.length === 0 ? (
        <p className="cu-events-muted">No reminders set.</p>
      ) : (
        <ul className="cu-event-reminders">
          {reminders.map((reminder) => (
            <li key={reminder.reminderId} className="cu-event-reminder">
              <span className="cu-event-reminder-text">
                <span>{formatReminderOffset(reminder.offsetMinutes)}</span>
                <span className="cu-events-muted">
                  {new Date(reminder.remindAt).toLocaleString(undefined, {
                    weekday: 'short',
                    day: 'numeric',
                    month: 'short',
                    hour: '2-digit',
                    minute: '2-digit',
                    ...clockOptions(),
                  })}
                </span>
              </span>
              <Badge tone={reminder.sentAt ? 'success' : 'neutral'}>{reminder.sentAt ? 'Sent' : 'Scheduled'}</Badge>
              {canEdit && !reminder.sentAt && (
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={busy}
                  aria-label={`Remove reminder ${formatReminderOffset(reminder.offsetMinutes)}`}
                  onClick={() => onRemove(reminder.reminderId)}
                >
                  Remove
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}

      <p className="cu-events-muted">Reminders go to members who answered Going or Maybe.</p>

      {canEdit &&
        (remindersOff ? (
          <p className="cu-events-muted">Reminders are turned off for your account.</p>
        ) : full ? (
          <p className="cu-events-muted">This event has the most reminders allowed ({maxReminders}).</p>
        ) : (
          <form
            className="cu-event-reminder-form"
            onSubmit={(e) => {
              e.preventDefault();
              if (!offsetError) onAdd(offset);
            }}
          >
            <div className="cu-field">
              <label className="cu-field-label" htmlFor={selectId}>
                Add a reminder
              </label>
              <select id={selectId} className="cu-events-select" value={choice} onChange={(e) => setChoice(e.target.value)}>
                {REMINDER_PRESETS.map((preset) => (
                  <option key={preset} value={String(preset)} disabled={reminderOffsetError(preset, startsAt, existing, nowMs) !== null}>
                    {formatReminderOffset(preset)}
                  </option>
                ))}
                <option value={CUSTOM}>Custom...</option>
              </select>
            </div>
            {choice === CUSTOM && (
              <>
                <div className="cu-field cu-event-reminder-amount">
                  <label className="cu-field-label" htmlFor={amountId}>
                    How long before
                  </label>
                  <input
                    id={amountId}
                    className="cu-input"
                    type="number"
                    min={unit === 'minutes' ? 0 : 1}
                    max={unit === 'days' ? MAX_REMINDER_OFFSET_MINUTES / 1440 : undefined}
                    step={1}
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                  />
                </div>
                <div className="cu-field">
                  <label className="cu-field-label" htmlFor={unitId}>
                    Unit
                  </label>
                  <select
                    id={unitId}
                    className="cu-events-select"
                    value={unit}
                    onChange={(e) => setUnit(e.target.value as ReminderUnit)}
                  >
                    <option value="minutes">minutes</option>
                    <option value="hours">hours</option>
                    <option value="days">days</option>
                  </select>
                </div>
              </>
            )}
            <Button type="submit" variant="secondary" size="sm" loading={busy} disabled={busy || offsetError !== null}>
              Add reminder
            </Button>
            {offsetError && choice === CUSTOM && (
              <span className="cu-field-error cu-event-reminder-error" role="alert">
                {offsetError}
              </span>
            )}
          </form>
        ))}
    </div>
  );
}

// ---------- Call the group ----------

export type EventCallBusy = CallType | 'NOTIFY' | null;

export interface EventCallPanelViewProps {
  /** Organiser, owner or admin. */
  isManager: boolean;
  /** Scheduled and not over. */
  callable: boolean;
  /** The group's ringing or active call, if any. */
  activeCall: ActiveCallDto | null;
  busy?: EventCallBusy;
  inCall?: boolean;
  onReturnToCall?: () => void;
  onCall: (type: CallType) => void;
  onNotify: () => void;
  onJoin: (callId: string) => void;
}

/** "Call the group" (FR-EVT-06): start an audio or video call for the event, or tell members to join now. */
export function EventCallPanelView({
  isManager,
  callable,
  activeCall,
  busy = null,
  inCall = false,
  onReturnToCall,
  onCall,
  onNotify,
  onJoin,
}: EventCallPanelViewProps) {
  const liveCall = activeCall && activeCall.status !== 'ENDED' ? activeCall : null;

  if (inCall && onReturnToCall) {
    return (
      <div className="cu-events-stack-tight">
        <div className="cu-event-call-live" role="status">
          <Badge tone="success">You are in a call</Badge>
          <Button variant="primary" size="sm" onClick={onReturnToCall}>
            Return to call
          </Button>
        </div>
        {isManager && callable && (
          <div className="cu-event-call-buttons">
            <Button
              variant="ghost"
              size="sm"
              loading={busy === 'NOTIFY'}
              disabled={busy !== null}
              onClick={onNotify}
              aria-label="Notify members to join now"
            >
              Notify members
            </Button>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="cu-events-stack-tight">
      {liveCall && (
        <div className="cu-event-call-live" role="status">
          <Badge tone="success">
            {liveCall.type === 'VIDEO' ? 'Video call' : 'Audio call'}
            {liveCall.status === 'RINGING' ? ' ringing' : ` · ${liveCall.participantIds.length} in call`}
          </Badge>
          <Button variant="primary" size="sm" onClick={() => onJoin(liveCall.callId)}>
            Join call
          </Button>
        </div>
      )}

      {isManager && callable && !liveCall && (
        <>
          <div className="cu-event-call-buttons" role="group" aria-label="Call the group">
            <Button
              variant="secondary"
              size="sm"
              loading={busy === 'AUDIO'}
              disabled={busy !== null}
              onClick={() => onCall('AUDIO')}
              aria-label="Call the group (audio)"
            >
              Audio call
            </Button>
            <Button
              variant="primary"
              size="sm"
              loading={busy === 'VIDEO'}
              disabled={busy !== null}
              onClick={() => onCall('VIDEO')}
              aria-label="Call the group (video)"
            >
              Video call
            </Button>
            <Button
              variant="ghost"
              size="sm"
              loading={busy === 'NOTIFY'}
              disabled={busy !== null}
              onClick={onNotify}
              aria-label="Notify members to join now"
            >
              Notify members
            </Button>
          </div>
          <p className="cu-events-muted">
            A call rings every member of the group. Notify sends a "join now" message without a call.
          </p>
        </>
      )}

      {isManager && callable && liveCall && (
        <p className="cu-events-muted">The group already has a call going. Join it.</p>
      )}

      {!callable && <p className="cu-events-muted">You can call the group while the event is scheduled and not over.</p>}

      {!isManager && callable && !liveCall && (
        <p className="cu-events-muted">The organiser can call the group from here. You'll get a ring when they do.</p>
      )}
    </div>
  );
}
