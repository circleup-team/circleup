import type { GroupRole } from '../groups/types.ts';
import type { EventDto, EventRequest, RsvpCounts, RsvpResponse } from './types.ts';
import { clockOptions } from '../../shared/preferences/index.ts';

// ---------- Paths ----------

export function eventPath(eventId: string): string {
  return `/events/${encodeURIComponent(eventId)}`;
}

// ---------- Phase and permissions (mirror Events Service) ----------

/**
 * Where an event is in its life:
 * {@code upcoming} before it starts, {@code live} between start and end, {@code past} once over,
 * {@code cancelled} once called off. An event with no end is over when it starts, as on the server.
 */
export type EventPhase = 'upcoming' | 'live' | 'past' | 'cancelled';

export function eventPhase(event: Pick<EventDto, 'status' | 'startsAt' | 'endsAt'>, nowMs: number = Date.now()): EventPhase {
  if (event.status === 'CANCELLED') {
    return 'cancelled';
  }
  const start = Date.parse(event.startsAt);
  if (start > nowMs) {
    return 'upcoming';
  }
  const end = event.endsAt ? Date.parse(event.endsAt) : Number.NaN;
  return Number.isFinite(end) && end > nowMs ? 'live' : 'past';
}

/** Organiser, or an owner or admin of the group: may edit, cancel, delete, set reminders and call the group. */
export function canManageEvent(
  event: Pick<EventDto, 'createdBy'>,
  userId: string | null | undefined,
  role: GroupRole | null | undefined,
): boolean {
  if (!userId) {
    return false;
  }
  return event.createdBy === userId || role === 'OWNER' || role === 'ADMIN';
}

/** Details, answers and reminders can change only before the start. */
export function isBeforeStart(event: Pick<EventDto, 'status' | 'startsAt' | 'endsAt'>, nowMs: number = Date.now()): boolean {
  return eventPhase(event, nowMs) === 'upcoming';
}

/** Cancelling and calling the group need a scheduled event that is not over. */
export function isScheduledAndNotOver(
  event: Pick<EventDto, 'status' | 'startsAt' | 'endsAt'>,
  nowMs: number = Date.now(),
): boolean {
  const phase = eventPhase(event, nowMs);
  return phase === 'upcoming' || phase === 'live';
}

// ---------- RSVPs ----------

export const RSVP_OPTIONS: readonly RsvpResponse[] = ['GOING', 'MAYBE', 'NOT_GOING'];

export function rsvpLabel(response: RsvpResponse): string {
  switch (response) {
    case 'GOING':
      return 'Going';
    case 'MAYBE':
      return 'Maybe';
    case 'NOT_GOING':
      return "Can't go";
  }
}

/** "3 going · 1 maybe · 2 can't go"; empty parts are left out. */
export function describeRsvpCounts(counts: RsvpCounts): string {
  const parts: string[] = [];
  if (counts.going > 0) parts.push(`${counts.going} going`);
  if (counts.maybe > 0) parts.push(`${counts.maybe} maybe`);
  if (counts.notGoing > 0) parts.push(`${counts.notGoing} can't go`);
  return parts.length > 0 ? parts.join(' · ') : 'No answers yet';
}

/** The counts after the viewer changes their answer from {@code from} to {@code to}, for an instant update. */
export function applyRsvpChange(counts: RsvpCounts, from: RsvpResponse | null, to: RsvpResponse | null): RsvpCounts {
  const next = { ...counts };
  const key = (r: RsvpResponse): keyof RsvpCounts => (r === 'GOING' ? 'going' : r === 'MAYBE' ? 'maybe' : 'notGoing');
  if (from) next[key(from)] = Math.max(0, next[key(from)] - 1);
  if (to) next[key(to)] += 1;
  return next;
}

// ---------- Form ----------

export const EVENT_TITLE_MAX = 200;
export const EVENT_DESCRIPTION_MAX = 2000;
export const EVENT_LOCATION_MAX = 500;

export interface EventPoint {
  lat: number;
  lng: number;
}

export interface EventFormValues {
  title: string;
  description: string;
  location: string;
  /** The point chosen on the map, if any. */
  point: EventPoint | null;
  /** {@code <input type="datetime-local">} value, in the browser's time zone. */
  startsAt: string;
  endsAt: string;
}

export type EventFormField = keyof EventFormValues;

const pad = (n: number) => String(n).padStart(2, '0');

/** ISO instant → {@code YYYY-MM-DDTHH:mm} in local time, for a datetime-local input. */
export function toLocalInputValue(iso: string | null | undefined): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** {@code YYYY-MM-DDTHH:mm} local → ISO instant; {@code null} when blank or not a valid time. */
export function fromLocalInputValue(value: string): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value.trim());
  if (!match) return null;
  const [, y, mo, d, h, mi] = match.map(Number) as [number, number, number, number, number, number];
  const date = new Date(y, mo - 1, d, h, mi, 0, 0);
  // Reject rolled-over dates such as 31 February.
  if (date.getMonth() !== mo - 1 || date.getDate() !== d) return null;
  return date.toISOString();
}

/** A sensible start for a new event: the next whole hour at least an hour away. */
export function defaultStartValue(nowMs: number = Date.now()): string {
  const date = new Date(nowMs + 60 * 60 * 1000);
  date.setMinutes(0, 0, 0);
  if (date.getTime() - nowMs < 60 * 60 * 1000) {
    date.setHours(date.getHours() + 1);
  }
  return toLocalInputValue(date.toISOString());
}

export function emptyEventForm(nowMs: number = Date.now()): EventFormValues {
  return { title: '', description: '', location: '', point: null, startsAt: defaultStartValue(nowMs), endsAt: '' };
}

export function eventToFormValues(event: EventDto): EventFormValues {
  return {
    title: event.title,
    description: event.description ?? '',
    location: event.location ?? '',
    point: eventPoint(event),
    startsAt: toLocalInputValue(event.startsAt),
    endsAt: toLocalInputValue(event.endsAt),
  };
}

export interface EventFormValidation {
  isValid: boolean;
  fieldErrors: Partial<Record<EventFormField, string>>;
  /** The request to send, when valid. */
  request?: EventRequest;
}

/** Checks the form as Events Service does: title required, start in the future, end after start. */
export function validateEventForm(values: EventFormValues, nowMs: number = Date.now()): EventFormValidation {
  const fieldErrors: Partial<Record<EventFormField, string>> = {};
  const title = values.title.trim();
  if (!title) {
    fieldErrors.title = 'Give the event a title.';
  } else if (title.length > EVENT_TITLE_MAX) {
    fieldErrors.title = `Title must be at most ${EVENT_TITLE_MAX} characters.`;
  }
  if (values.description.trim().length > EVENT_DESCRIPTION_MAX) {
    fieldErrors.description = `Description must be at most ${EVENT_DESCRIPTION_MAX} characters.`;
  }
  if (values.location.trim().length > EVENT_LOCATION_MAX) {
    fieldErrors.location = `Location must be at most ${EVENT_LOCATION_MAX} characters.`;
  }

  const startsAt = fromLocalInputValue(values.startsAt);
  if (!values.startsAt.trim()) {
    fieldErrors.startsAt = 'Choose when the event starts.';
  } else if (!startsAt) {
    fieldErrors.startsAt = 'Enter a valid date and time.';
  } else if (Date.parse(startsAt) <= nowMs) {
    fieldErrors.startsAt = 'The start must be in the future.';
  }

  let endsAt: string | null = null;
  if (values.endsAt.trim()) {
    endsAt = fromLocalInputValue(values.endsAt);
    if (!endsAt) {
      fieldErrors.endsAt = 'Enter a valid date and time.';
    } else if (startsAt && Date.parse(endsAt) <= Date.parse(startsAt)) {
      fieldErrors.endsAt = 'The end must be after the start.';
    }
  }

  const isValid = Object.keys(fieldErrors).length === 0;
  return {
    isValid,
    fieldErrors,
    request: isValid
      ? {
          title,
          description: values.description.trim() || null,
          location: values.location.trim() || null,
          latitude: values.point?.lat ?? null,
          longitude: values.point?.lng ?? null,
          startsAt: startsAt!,
          endsAt,
        }
      : undefined,
  };
}

// ---------- Place ----------

type EventPlaceFields = Pick<EventDto, 'location' | 'latitude' | 'longitude'>;

export function eventPoint(event: Pick<EventDto, 'latitude' | 'longitude'>): EventPoint | null {
  const { latitude, longitude } = event;
  return typeof latitude === 'number' && typeof longitude === 'number' ? { lat: latitude, lng: longitude } : null;
}

/** What to show for where the event is; null when nothing was given. */
export function eventPlaceName(event: EventPlaceFields): string | null {
  return event.location?.trim() || (eventPoint(event) ? 'Place on the map' : null);
}

/** Text that says the event is not at a place one can travel to. */
const NOT_A_PLACE =
  /^(online|virtual|remote|tbd|tba|(on |a |an |by )*((video|audio|voice|phone|group|circleup) ?)*(call|chat|meeting)|(on |via )?(zoom|google meet|gmeet|(ms |microsoft )?teams|skype|discord|whatsapp|circleup)( (call|meeting|link))?)[.!]?$/i;

/**
 * Where clicking the place leads: Google Maps with the route to the point on the map, or else to
 * what was typed; a typed web address opens itself. Null when there is nowhere to go.
 */
export function eventPlaceLink(event: EventPlaceFields): { href: string; directions: boolean } | null {
  const directions = (destination: string) => ({
    href: `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(destination)}`,
    directions: true,
  });
  const point = eventPoint(event);
  if (point) return directions(`${point.lat},${point.lng}`);
  const text = event.location?.trim() ?? '';
  if (/^https?:\/\/\S+$/i.test(text)) return { href: text, directions: false };
  if (!text || /https?:\/\//i.test(text) || NOT_A_PLACE.test(text)) return null;
  return directions(text);
}

// ---------- Reminders ----------

/** 30 days, the most Events Service allows. */
export const MAX_REMINDER_OFFSET_MINUTES = 43_200;

export const REMINDER_PRESETS: readonly number[] = [0, 10, 30, 60, 120, 1440, 2880, 10_080];

export type ReminderUnit = 'minutes' | 'hours' | 'days';

export function toOffsetMinutes(amount: number, unit: ReminderUnit): number {
  const factor = unit === 'days' ? 1440 : unit === 'hours' ? 60 : 1;
  return Math.round(amount * factor);
}

/** 0 → "When it starts", 90 → "1 hour 30 minutes before", 2880 → "2 days before". */
export function formatReminderOffset(offsetMinutes: number): string {
  if (offsetMinutes <= 0) {
    return 'When it starts';
  }
  const days = Math.floor(offsetMinutes / 1440);
  const hours = Math.floor((offsetMinutes % 1440) / 60);
  const minutes = offsetMinutes % 60;
  const parts: string[] = [];
  const add = (n: number, unit: string) => {
    if (n > 0) parts.push(`${n} ${unit}${n === 1 ? '' : 's'}`);
  };
  if (days > 0 && days % 7 === 0 && hours === 0 && minutes === 0) {
    add(days / 7, 'week');
  } else {
    add(days, 'day');
    add(hours, 'hour');
    add(minutes, 'minute');
  }
  return `${parts.slice(0, 2).join(' ')} before`;
}

/** Why a reminder at {@code offsetMinutes} cannot be added, or {@code null} if it can. */
export function reminderOffsetError(
  offsetMinutes: number,
  startsAt: string,
  existingOffsets: readonly number[],
  nowMs: number = Date.now(),
): string | null {
  if (!Number.isInteger(offsetMinutes) || offsetMinutes < 0 || offsetMinutes > MAX_REMINDER_OFFSET_MINUTES) {
    return 'A reminder can be at most 30 days before the start.';
  }
  if (existingOffsets.includes(offsetMinutes)) {
    return 'There is already a reminder at that time.';
  }
  if (Date.parse(startsAt) - offsetMinutes * 60_000 <= nowMs) {
    return 'That time has already passed.';
  }
  return null;
}

// ---------- Display ----------

/** "Sat, 27 Dec 2026 · 18:00 – 21:00", or across days "Sat, 27 Dec, 18:00 – Sun, 28 Dec, 02:00". */
export function formatEventSchedule(
  event: Pick<EventDto, 'startsAt' | 'endsAt'>,
  options: { locale?: string; timeZone?: string } = {},
): string {
  const { locale, timeZone } = options;
  const start = new Date(event.startsAt);
  const day = new Intl.DateTimeFormat(locale, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone });
  const time = new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit', timeZone, ...clockOptions() });
  if (!event.endsAt) {
    return `${day.format(start)} · ${time.format(start)}`;
  }
  const end = new Date(event.endsAt);
  if (day.format(start) === day.format(end)) {
    return `${day.format(start)} · ${time.format(start)} – ${time.format(end)}`;
  }
  const dayTime = new Intl.DateTimeFormat(locale, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    timeZone,
    ...clockOptions(),
  });
  return `${dayTime.format(start)} – ${dayTime.format(end)}`;
}

/** Month and day for the date tile of a list row: {@code { month: 'Dec', day: '27' }}. */
export function dateTileParts(iso: string, options: { locale?: string; timeZone?: string } = {}): { month: string; day: string } {
  const date = new Date(iso);
  return {
    month: new Intl.DateTimeFormat(options.locale, { month: 'short', timeZone: options.timeZone }).format(date),
    day: new Intl.DateTimeFormat(options.locale, { day: 'numeric', timeZone: options.timeZone }).format(date),
  };
}

/** "in 3 days", "in 2 hours", "in 5 minutes", "starting now", or "" once started. */
export function formatStartsIn(startsAt: string, nowMs: number = Date.now()): string {
  const diffMinutes = Math.round((Date.parse(startsAt) - nowMs) / 60_000);
  if (diffMinutes < 0) return '';
  if (diffMinutes === 0) return 'starting now';
  const rtf = new Intl.RelativeTimeFormat('en', { numeric: 'always' });
  if (diffMinutes < 60) return rtf.format(diffMinutes, 'minute');
  const hours = Math.round(diffMinutes / 60);
  if (hours < 48) return rtf.format(hours, 'hour');
  return rtf.format(Math.round(diffMinutes / 1440), 'day');
}

// ---------- Notifications ----------

export type EventNotificationType = 'EVENT_CREATED' | 'EVENT_UPDATED' | 'EVENT_CANCELLED' | 'EVENT_CALL' | 'EVENT_REMINDER';

const EVENT_NOTIFICATION_TYPES: readonly string[] = [
  'EVENT_CREATED',
  'EVENT_UPDATED',
  'EVENT_CANCELLED',
  'EVENT_CALL',
  'EVENT_REMINDER',
];

/** An event notification from Group Service's stream. */
export interface EventNotice {
  type: EventNotificationType;
  eventId: string;
  groupId: string | null;
  eventTitle: string | null;
  title: string;
  message: string;
  notificationId: string | null;
}

/** Reads an event notification ({@code data.eventId}); {@code null} for anything else. */
export function parseEventNotice(notification: {
  id?: string;
  groupId?: string | null;
  notificationType?: string;
  title?: string;
  message?: string;
  data?: Record<string, unknown> | null;
} | null | undefined): EventNotice | null {
  if (!notification || !notification.notificationType || !EVENT_NOTIFICATION_TYPES.includes(notification.notificationType)) {
    return null;
  }
  const data = notification.data && typeof notification.data === 'object' ? notification.data : {};
  const read = (key: string) => {
    const value = data[key];
    return typeof value === 'string' && value.trim() ? value.trim() : null;
  };
  const eventId = read('eventId');
  if (!eventId) {
    return null;
  }
  return {
    type: notification.notificationType as EventNotificationType,
    eventId,
    groupId: read('groupId') ?? notification.groupId ?? null,
    eventTitle: read('title'),
    title: notification.title || 'Event',
    message: notification.message || '',
    notificationId: notification.id ?? null,
  };
}
