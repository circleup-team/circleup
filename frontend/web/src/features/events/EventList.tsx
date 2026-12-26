import { useState, type ReactNode } from 'react';
import { Badge, EmptyState } from '../../components/ui/index.ts';
import {
  dateTileParts,
  describeRsvpCounts,
  eventPhase,
  eventPlaceName,
  formatEventSchedule,
  formatStartsIn,
  rsvpLabel,
} from './eventLogic.ts';
import type { EventDto } from './types.ts';
import './events.css';

export interface EventListItemProps {
  event: EventDto;
  /** Shown under the title, e.g. on lists that mix groups. */
  groupName?: string | null;
  onOpen: (eventId: string) => void;
  nowMs: number;
}

/** One event row: date tile, title, time, place, the viewer's answer and the counts. */
export function EventListItem({ event, groupName, onOpen, nowMs }: EventListItemProps) {
  const phase = eventPhase(event, nowMs);
  const tile = dateTileParts(event.startsAt);
  const startsIn = phase === 'upcoming' ? formatStartsIn(event.startsAt, nowMs) : '';

  return (
    <li className={['cu-event-row', phase === 'cancelled' ? 'cu-event-row-cancelled' : ''].filter(Boolean).join(' ')}>
      <button
        type="button"
        className="cu-event-row-button"
        onClick={() => onOpen(event.eventId)}
        aria-label={`Open event ${event.title}`}
      >
        <span className="cu-event-date-tile" aria-hidden="true">
          <span className="cu-event-date-month">{tile.month}</span>
          <span className="cu-event-date-day">{tile.day}</span>
        </span>
        <span className="cu-event-row-body">
          <span className="cu-event-row-title">{event.title}</span>
          <span className="cu-event-row-meta">
            {formatEventSchedule(event)}
            {startsIn && <span className="cu-event-row-soon"> · {startsIn}</span>}
          </span>
          {(eventPlaceName(event) || groupName) && (
            <span className="cu-event-row-meta">
              {[eventPlaceName(event), groupName].filter(Boolean).join(' · ')}
            </span>
          )}
          <span className="cu-event-row-meta">{describeRsvpCounts(event.rsvpCounts)}</span>
        </span>
        <span className="cu-event-row-badges">
          <EventPhaseBadge phase={phase} />
          {event.myRsvp && phase !== 'cancelled' && (
            <Badge tone={event.myRsvp === 'GOING' ? 'success' : event.myRsvp === 'MAYBE' ? 'warning' : 'neutral'}>
              {rsvpLabel(event.myRsvp)}
            </Badge>
          )}
        </span>
      </button>
    </li>
  );
}

export function EventPhaseBadge({ phase }: { phase: ReturnType<typeof eventPhase> }) {
  switch (phase) {
    case 'cancelled':
      return <Badge tone="danger">Cancelled</Badge>;
    case 'live':
      return <Badge tone="success">Happening now</Badge>;
    case 'past':
      return <Badge tone="neutral">Ended</Badge>;
    default:
      return null;
  }
}

export interface EventListViewProps {
  events: readonly EventDto[];
  onOpen: (eventId: string) => void;
  groupNames?: ReadonlyMap<string, string>;
  emptyTitle?: string;
  emptyDescription?: string;
  emptyAction?: ReactNode;
  nowMs?: number;
}

export function EventListView({
  events,
  onOpen,
  groupNames,
  emptyTitle = 'No events',
  emptyDescription,
  emptyAction,
  nowMs,
}: EventListViewProps) {
  // Read once per mount: the list is reloaded far more often than an event changes phase.
  const [mountedAt] = useState(() => Date.now());
  if (events.length === 0) {
    return <EmptyState title={emptyTitle} description={emptyDescription} action={emptyAction} />;
  }
  return (
    <ul className="cu-event-list">
      {events.map((event) => (
        <EventListItem
          key={event.eventId}
          event={event}
          groupName={groupNames?.get(event.groupId) ?? null}
          onOpen={onOpen}
          nowMs={nowMs ?? mountedAt}
        />
      ))}
    </ul>
  );
}
