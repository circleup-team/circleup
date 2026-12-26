import { useState } from 'react';
import { Button, Icon } from '../../../components/ui/index.ts';
import { isFlagOn } from '../../../shared/flags/index.ts';
import { dateTileParts, eventPhase, formatEventSchedule, isBeforeStart, RSVP_OPTIONS, rsvpLabel } from '../../events/eventLogic.ts';
import type { EventDto, RsvpResponse } from '../../events/types.ts';
import { MessageMeta } from './MessageMeta.tsx';
import { PreviewCard } from './PreviewCard.tsx';
import type { CardHost, MessageCardProps } from './types.ts';

/** An event with its time, who is coming and the user's own answer, always as Events Service has it now. */
export function EventCard(props: MessageCardProps) {
  const { message, host } = props;
  const event = message.referenceId ? host?.events?.byId.get(message.referenceId) : undefined;
  if (host && event && isFlagOn('FEATURE_EVENT_CARDS')) {
    return <EventCardView {...props} host={host} event={event} />;
  }
  return <PreviewCard {...props} icon="calendar" label={host?.events?.complete && !event ? 'Deleted event' : 'Event'} />;
}

export function EventCardView({
  message,
  own,
  read,
  chatEnabled,
  host,
  event,
  nowMs,
}: MessageCardProps & { host: CardHost; event: EventDto; nowMs?: number }) {
  const [busy, setBusy] = useState<RsvpResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { onAnswerEvent, onOpenEvent } = host;
  const phase = eventPhase(event, nowMs);
  const { month, day } = dateTileParts(event.startsAt);
  const { going, maybe, notGoing } = event.rsvpCounts;

  async function answer(response: RsvpResponse) {
    if (!onAnswerEvent || response === event.myRsvp) return;
    setBusy(response);
    setError(null);
    try {
      await onAnswerEvent(event.eventId, response);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Your answer could not be saved.');
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="cu-chat-card cu-chat-event">
      <span className="cu-chat-event-date" aria-hidden="true">
        <small>{month}</small>
        <strong>{day}</strong>
      </span>
      <div className="cu-chat-card-text">
        <strong>{event.title}</strong>
        <span>{formatEventSchedule(event)}</span>
        {phase !== 'upcoming' && (
          <span className={`cu-chat-event-phase cu-chat-event-${phase}`}>
            {{ live: 'Happening now', past: 'Ended', cancelled: 'Cancelled' }[phase]}
          </span>
        )}
      </div>
      <div className="cu-chat-expense-details">
        {event.location && (
          <span className="cu-chat-event-place">
            <Icon name="pin" size={15} /> {event.location}
          </span>
        )}
        <span>
          {going} going{maybe > 0 && ` · ${maybe} maybe`}
          {notGoing > 0 && ` · ${notGoing} can’t go`}
        </span>
      </div>
      {onAnswerEvent && chatEnabled && isBeforeStart(event, nowMs) && (
        <div className="cu-chat-event-answers" role="group" aria-label="Are you going?">
          {RSVP_OPTIONS.map((option) => (
            <button
              key={option}
              type="button"
              aria-pressed={event.myRsvp === option}
              aria-busy={busy === option}
              disabled={busy !== null}
              onClick={() => void answer(option)}
            >
              {rsvpLabel(option)}
            </button>
          ))}
        </div>
      )}
      {error && (
        <span className="cu-chat-expense-note" role="alert">
          {error}
        </span>
      )}
      {onOpenEvent && (
        <Button size="sm" variant="ghost" className="cu-chat-event-open" onClick={() => onOpenEvent(event.eventId)}>
          Open event
        </Button>
      )}
      <MessageMeta message={message} own={own} read={read} className="cu-chat-card-meta" />
    </div>
  );
}
