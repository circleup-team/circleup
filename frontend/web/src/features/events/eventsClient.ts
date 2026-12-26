import type { ApiErrorPayload } from '../../shared/auth/index.ts';
import type { CallType } from '../calls/types.ts';
import {
  EventsApiError,
  type EffectiveEventRules,
  type EventCallMode,
  type EventCallResponse,
  type EventDto,
  type EventListResponse,
  type EventListWhen,
  type EventRemindersResponse,
  type EventRequest,
  type EventRsvpsResponse,
  type ReminderDto,
  type RsvpResponse,
} from './types.ts';

export type AuthorizedFetch = (pathOrUrl: string, init?: RequestInit) => Promise<Response>;

/**
 * Events Service lives under {@code /api/v1} on APISIX ({@code infra/apisix/routes/events.yaml}).
 * Accepts an {@code apiBaseUrl} with or without the {@code /api/v1} suffix.
 */
export function resolveEventsApiRoot(apiBaseUrl: string): string {
  const trimmed = apiBaseUrl.trim().replace(/\/+$/, '');
  const origin = trimmed.replace(/\/api\/v1$/i, '');
  return `${origin}/api/v1`;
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

  throw new EventsApiError({
    status: payload?.status ?? response.status,
    error: payload?.error ?? (response.statusText || 'ERROR'),
    message: payload?.message || fallbackMessage,
    path: payload?.path,
    fieldErrors: payload?.fieldErrors,
  });
}

/** Trims the text and sends blank optional fields as null, so an edit clears them. */
function toRequestBody(request: EventRequest): Record<string, unknown> {
  const optional = (value: string | null | undefined) => {
    const trimmed = value?.trim() ?? '';
    return trimmed ? trimmed : null;
  };
  return {
    title: request.title.trim(),
    description: optional(request.description),
    location: optional(request.location),
    latitude: request.latitude ?? null,
    longitude: request.longitude ?? null,
    startsAt: request.startsAt,
    endsAt: request.endsAt ?? null,
  };
}

export interface ListEventsParams {
  when?: EventListWhen;
  page?: number;
  size?: number;
}

export interface EventsClient {
  /** The group's events that have not ended ({@code upcoming}, soonest first) or have ({@code past}). */
  listGroupEvents(groupId: string, params?: ListEventsParams): Promise<EventListResponse>;
  /** The caller's upcoming events in every group that they are going or might go to. */
  listMyUpcoming(params?: { page?: number; size?: number }): Promise<EventListResponse>;
  getEvent(eventId: string): Promise<EventDto>;
  createEvent(groupId: string, request: EventRequest): Promise<EventDto>;
  updateEvent(eventId: string, request: EventRequest): Promise<EventDto>;
  cancelEvent(eventId: string): Promise<EventDto>;
  deleteEvent(eventId: string): Promise<void>;
  /** Records the answer, replacing an earlier one; returns the event with its new counts. */
  answer(eventId: string, response: RsvpResponse): Promise<EventDto>;
  withdrawAnswer(eventId: string): Promise<void>;
  listAnswers(eventId: string): Promise<EventRsvpsResponse>;
  listReminders(eventId: string): Promise<EventRemindersResponse>;
  addReminder(eventId: string, offsetMinutes: number): Promise<ReminderDto>;
  deleteReminder(eventId: string, reminderId: string): Promise<void>;
  /** Starts a group call for the event ({@code CALL}) or notifies the members ({@code NOTIFY}). */
  callGroup(eventId: string, mode: EventCallMode, callType?: CallType): Promise<EventCallResponse>;
  getEffectiveRules(): Promise<EffectiveEventRules>;
}

export function createEventsClient(authorizedFetch: AuthorizedFetch, apiBaseUrl: string): EventsClient {
  const root = resolveEventsApiRoot(apiBaseUrl);
  const eventUrl = (eventId: string, suffix = '') => `${root}/events/${encodeURIComponent(eventId)}${suffix}`;
  const pageQuery = (params: Record<string, string | number | undefined>) => {
    const search = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined) search.set(key, String(value));
    }
    const query = search.toString();
    return query ? `?${query}` : '';
  };

  return {
    async listGroupEvents(groupId, params = {}) {
      const query = pageQuery({ when: params.when ?? 'upcoming', page: params.page, size: params.size });
      const response = await authorizedFetch(`${root}/groups/${encodeURIComponent(groupId)}/events${query}`);
      return parseJsonOrThrow<EventListResponse>(response, 'Unable to load events.');
    },

    async listMyUpcoming(params = {}) {
      const response = await authorizedFetch(`${root}/events/me/upcoming${pageQuery({ page: params.page, size: params.size })}`);
      return parseJsonOrThrow<EventListResponse>(response, 'Unable to load your events.');
    },

    async getEvent(eventId) {
      const response = await authorizedFetch(eventUrl(eventId));
      return parseJsonOrThrow<EventDto>(response, 'Unable to load the event.');
    },

    async createEvent(groupId, request) {
      const response = await authorizedFetch(`${root}/groups/${encodeURIComponent(groupId)}/events`, {
        method: 'POST',
        body: JSON.stringify(toRequestBody(request)),
      });
      return parseJsonOrThrow<EventDto>(response, 'Unable to create the event.');
    },

    async updateEvent(eventId, request) {
      const response = await authorizedFetch(eventUrl(eventId), {
        method: 'PUT',
        body: JSON.stringify(toRequestBody(request)),
      });
      return parseJsonOrThrow<EventDto>(response, 'Unable to save the event.');
    },

    async cancelEvent(eventId) {
      const response = await authorizedFetch(eventUrl(eventId, '/cancel'), { method: 'POST' });
      return parseJsonOrThrow<EventDto>(response, 'Unable to cancel the event.');
    },

    async deleteEvent(eventId) {
      const response = await authorizedFetch(eventUrl(eventId), { method: 'DELETE' });
      return parseJsonOrThrow<void>(response, 'Unable to delete the event.');
    },

    async answer(eventId, rsvp) {
      const response = await authorizedFetch(eventUrl(eventId, '/rsvp'), {
        method: 'PUT',
        body: JSON.stringify({ response: rsvp }),
      });
      return parseJsonOrThrow<EventDto>(response, 'Unable to save your answer.');
    },

    async withdrawAnswer(eventId) {
      const response = await authorizedFetch(eventUrl(eventId, '/rsvp'), { method: 'DELETE' });
      return parseJsonOrThrow<void>(response, 'Unable to take back your answer.');
    },

    async listAnswers(eventId) {
      const response = await authorizedFetch(eventUrl(eventId, '/rsvps'));
      return parseJsonOrThrow<EventRsvpsResponse>(response, 'Unable to load who is coming.');
    },

    async listReminders(eventId) {
      const response = await authorizedFetch(eventUrl(eventId, '/reminders'));
      return parseJsonOrThrow<EventRemindersResponse>(response, 'Unable to load reminders.');
    },

    async addReminder(eventId, offsetMinutes) {
      const response = await authorizedFetch(eventUrl(eventId, '/reminders'), {
        method: 'POST',
        body: JSON.stringify({ offsetMinutes }),
      });
      return parseJsonOrThrow<ReminderDto>(response, 'Unable to add the reminder.');
    },

    async deleteReminder(eventId, reminderId) {
      const response = await authorizedFetch(eventUrl(eventId, `/reminders/${encodeURIComponent(reminderId)}`), {
        method: 'DELETE',
      });
      return parseJsonOrThrow<void>(response, 'Unable to remove the reminder.');
    },

    async callGroup(eventId, mode, callType) {
      const body: { mode: EventCallMode; callType?: CallType } = { mode };
      if (mode === 'CALL' && callType) body.callType = callType;
      const response = await authorizedFetch(eventUrl(eventId, '/call'), {
        method: 'POST',
        body: JSON.stringify(body),
      });
      return parseJsonOrThrow<EventCallResponse>(
        response,
        mode === 'CALL' ? 'Unable to start the call.' : 'Unable to notify the group.',
      );
    },

    async getEffectiveRules() {
      const response = await authorizedFetch(`${root}/events/rules/effective`);
      return parseJsonOrThrow<EffectiveEventRules>(response, 'Unable to load event settings.');
    },
  };
}
