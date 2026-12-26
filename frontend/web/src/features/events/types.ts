import type { ApiErrorPayload } from '../../shared/auth/index.ts';
import type { CallDto, CallType } from '../calls/types.ts';

/** Events Service {@code EventStatus}. Whether a scheduled event is upcoming or past follows from its times. */
export type EventStatus = 'SCHEDULED' | 'CANCELLED';

/** A member's answer to an event (Events Service {@code RsvpResponse}). */
export type RsvpResponse = 'GOING' | 'MAYBE' | 'NOT_GOING';

/** How many members gave each answer (FR-EVT-07). */
export interface RsvpCounts {
  going: number;
  maybe: number;
  notGoing: number;
}

/** An event as one member sees it ({@code EventDto}). */
export interface EventDto {
  eventId: string;
  groupId: string;
  title: string;
  description: string | null;
  location: string | null;
  /** The point chosen on the map; both or neither. */
  latitude?: number | null;
  longitude?: number | null;
  startsAt: string;
  /** null if the event has no set end. */
  endsAt: string | null;
  status: EventStatus;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  cancelledAt: string | null;
  rsvpCounts: RsvpCounts;
  /** The viewer's own answer; null if they have not answered. */
  myRsvp: RsvpResponse | null;
}

/** One page of events ({@code EventListResponse}); {@code page} is 0-based. */
export interface EventListResponse {
  items: EventDto[];
  page: number;
  size: number;
  total: number;
}

/**
 * Body of {@code POST /groups/{groupId}/events} and {@code PUT /events/{eventId}}. An edit
 * replaces every field, so leaving out {@code description} clears it.
 */
export interface EventRequest {
  title: string;
  description?: string | null;
  location?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  startsAt: string;
  endsAt?: string | null;
}

export interface RsvpDto {
  userId: string;
  response: RsvpResponse;
  respondedAt: string;
}

/** {@code GET /events/{eventId}/rsvps}: who answered and how, earliest first. */
export interface EventRsvpsResponse {
  eventId: string;
  counts: RsvpCounts;
  items: RsvpDto[];
}

/** A reminder of an event ({@code ReminderDto}); {@code sentAt} is null while pending. */
export interface ReminderDto {
  reminderId: string;
  eventId: string;
  offsetMinutes: number;
  remindAt: string;
  sentAt: string | null;
}

export interface EventRemindersResponse {
  eventId: string;
  items: ReminderDto[];
}

/** The event rules that apply to the signed-in user (R-EVT-1 to R-EVT-3). */
export interface EffectiveEventRules {
  eventsEnabled: boolean;
  maxUpcomingEventsPerGroup: number;
  /** 0 turns reminders off. */
  maxRemindersPerEvent: number;
}

/** {@code CALL} starts a group call; {@code NOTIFY} sends a "join now" notification (FR-EVT-06). */
export type EventCallMode = 'CALL' | 'NOTIFY';

/** What {@code POST /events/{eventId}/call} did. */
export interface EventCallResponse {
  eventId: string;
  mode: EventCallMode;
  /** The call started, for {@code CALL}. */
  call: Pick<CallDto, 'callId' | 'groupId' | 'startedBy' | 'startedAt'> & { type: CallType; status: string } | null;
  /** How many members were notified, for {@code NOTIFY}. */
  notifiedCount: number | null;
}

export type EventListWhen = 'upcoming' | 'past';

export class EventsApiError extends Error {
  readonly status: number;
  readonly error: string;
  readonly path?: string;
  readonly fieldErrors?: ApiErrorPayload['fieldErrors'];

  constructor(payload: ApiErrorPayload) {
    super(payload.message || 'Event request failed');
    this.name = 'EventsApiError';
    this.status = payload.status;
    this.error = payload.error;
    this.path = payload.path;
    this.fieldErrors = payload.fieldErrors;
  }
}
