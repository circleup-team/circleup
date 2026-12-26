import assert from 'node:assert/strict';
import test from 'node:test';
import { parseNotificationPayload, CallSignalSocket, type WebSocketLike } from '../src/features/calls/callSignals.ts';
import {
  applyRsvpChange,
  canManageEvent,
  dateTileParts,
  describeRsvpCounts,
  defaultStartValue,
  eventPath,
  eventPhase,
  eventToFormValues,
  formatEventSchedule,
  formatReminderOffset,
  formatStartsIn,
  fromLocalInputValue,
  isBeforeStart,
  isScheduledAndNotOver,
  parseEventNotice,
  reminderOffsetError,
  toLocalInputValue,
  toOffsetMinutes,
  validateEventForm,
  type EventFormValues,
} from '../src/features/events/eventLogic.ts';
import { createEventsClient, resolveEventsApiRoot } from '../src/features/events/eventsClient.ts';
import { EventsApiError, type EventDto } from '../src/features/events/types.ts';

const GROUP_ID = '22222222-2222-4222-8222-222222222222';
const EVENT_ID = '55555555-5555-4555-8555-555555555555';
const ORGANISER_ID = '44444444-4444-4444-8444-444444444444';
const MEMBER_ID = '11111111-1111-4111-8111-111111111111';

const NOW = Date.parse('2026-12-22T10:00:00Z');
const HOUR = 60 * 60 * 1000;

const EVENT: EventDto = {
  eventId: EVENT_ID,
  groupId: GROUP_ID,
  title: 'Movie night',
  description: 'Bring snacks',
  location: "Riya's place",
  startsAt: '2026-12-27T18:00:00Z',
  endsAt: '2026-12-27T21:00:00Z',
  status: 'SCHEDULED',
  createdBy: ORGANISER_ID,
  createdAt: '2026-12-20T10:00:00Z',
  updatedAt: '2026-12-20T10:00:00Z',
  cancelledAt: null,
  rsvpCounts: { going: 3, maybe: 1, notGoing: 0 },
  myRsvp: null,
};

interface RecordedRequest {
  url: string;
  init: RequestInit;
}

function jsonResponse(status: number, body?: unknown): Response {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
  });
}

function recordingFetch(responses: Response[]) {
  const requests: RecordedRequest[] = [];
  const fetchImpl = async (url: string, init: RequestInit = {}) => {
    requests.push({ url, init });
    const next = responses.shift();
    if (!next) throw new Error(`Unexpected request ${url}`);
    return next;
  };
  return { requests, fetchImpl };
}

const ROOT = 'https://localhost:9443/api/v1';

// ---------- Client ----------

test('resolveEventsApiRoot always targets /api/v1 on the gateway', () => {
  assert.equal(resolveEventsApiRoot('https://localhost:9443/api/v1'), ROOT);
  assert.equal(resolveEventsApiRoot('https://localhost:9443/api/v1/'), ROOT);
  assert.equal(resolveEventsApiRoot('https://localhost:9443'), ROOT);
});

test('events client: lists, reads and changes events on the Events Service routes', async () => {
  const page = { items: [EVENT], page: 0, size: 20, total: 1 };
  const { requests, fetchImpl } = recordingFetch([
    jsonResponse(200, page),
    jsonResponse(200, page),
    jsonResponse(200, page),
    jsonResponse(200, EVENT),
    jsonResponse(201, EVENT),
    jsonResponse(200, EVENT),
    jsonResponse(200, { ...EVENT, status: 'CANCELLED' }),
    jsonResponse(204),
  ]);
  const client = createEventsClient(fetchImpl, `${ROOT}/`);

  assert.deepEqual(await client.listGroupEvents(GROUP_ID), page);
  await client.listGroupEvents(GROUP_ID, { when: 'past', page: 2, size: 10 });
  await client.listMyUpcoming({ size: 50 });
  await client.getEvent(EVENT_ID);
  await client.createEvent(GROUP_ID, {
    title: '  Movie night ',
    description: '   ',
    location: " Riya's place ",
    startsAt: EVENT.startsAt,
  });
  await client.updateEvent(EVENT_ID, { title: 'Movie night', startsAt: EVENT.startsAt, endsAt: EVENT.endsAt });
  const cancelled = await client.cancelEvent(EVENT_ID);
  assert.equal(cancelled.status, 'CANCELLED');
  assert.equal(await client.deleteEvent(EVENT_ID), undefined);

  const calls = requests.map((r) => `${r.init.method ?? 'GET'} ${r.url}`);
  assert.deepEqual(calls, [
    `GET ${ROOT}/groups/${GROUP_ID}/events?when=upcoming`,
    `GET ${ROOT}/groups/${GROUP_ID}/events?when=past&page=2&size=10`,
    `GET ${ROOT}/events/me/upcoming?size=50`,
    `GET ${ROOT}/events/${EVENT_ID}`,
    `POST ${ROOT}/groups/${GROUP_ID}/events`,
    `PUT ${ROOT}/events/${EVENT_ID}`,
    `POST ${ROOT}/events/${EVENT_ID}/cancel`,
    `DELETE ${ROOT}/events/${EVENT_ID}`,
  ]);
  // Text is trimmed; blank optional fields are sent as null so an edit clears them.
  assert.deepEqual(JSON.parse(String(requests[4]!.init.body)), {
    title: 'Movie night',
    description: null,
    location: "Riya's place",
    latitude: null,
    longitude: null,
    startsAt: EVENT.startsAt,
    endsAt: null,
  });
  assert.deepEqual(JSON.parse(String(requests[5]!.init.body)), {
    title: 'Movie night',
    description: null,
    location: null,
    latitude: null,
    longitude: null,
    startsAt: EVENT.startsAt,
    endsAt: EVENT.endsAt,
  });
});

test('events client: RSVPs, reminders, call the group and rules', async () => {
  const reminder = {
    reminderId: 'r-1',
    eventId: EVENT_ID,
    offsetMinutes: 60,
    remindAt: '2026-12-27T17:00:00Z',
    sentAt: null,
  };
  const { requests, fetchImpl } = recordingFetch([
    jsonResponse(200, { ...EVENT, myRsvp: 'GOING' }),
    jsonResponse(204),
    jsonResponse(200, { eventId: EVENT_ID, counts: EVENT.rsvpCounts, items: [] }),
    jsonResponse(200, { eventId: EVENT_ID, items: [reminder] }),
    jsonResponse(201, reminder),
    jsonResponse(204),
    jsonResponse(201, { eventId: EVENT_ID, mode: 'CALL', call: { callId: 'c-1' }, notifiedCount: null }),
    jsonResponse(200, { eventId: EVENT_ID, mode: 'NOTIFY', call: null, notifiedCount: 4 }),
    jsonResponse(200, { eventsEnabled: true, maxUpcomingEventsPerGroup: 20, maxRemindersPerEvent: 3 }),
  ]);
  const client = createEventsClient(fetchImpl, ROOT);

  assert.equal((await client.answer(EVENT_ID, 'GOING')).myRsvp, 'GOING');
  await client.withdrawAnswer(EVENT_ID);
  await client.listAnswers(EVENT_ID);
  assert.equal((await client.listReminders(EVENT_ID)).items.length, 1);
  await client.addReminder(EVENT_ID, 60);
  await client.deleteReminder(EVENT_ID, 'r-1');
  assert.equal((await client.callGroup(EVENT_ID, 'CALL', 'VIDEO')).call?.callId, 'c-1');
  assert.equal((await client.callGroup(EVENT_ID, 'NOTIFY', 'VIDEO')).notifiedCount, 4);
  assert.equal((await client.getEffectiveRules()).maxRemindersPerEvent, 3);

  const calls = requests.map((r) => `${r.init.method ?? 'GET'} ${r.url}`);
  assert.deepEqual(calls, [
    `PUT ${ROOT}/events/${EVENT_ID}/rsvp`,
    `DELETE ${ROOT}/events/${EVENT_ID}/rsvp`,
    `GET ${ROOT}/events/${EVENT_ID}/rsvps`,
    `GET ${ROOT}/events/${EVENT_ID}/reminders`,
    `POST ${ROOT}/events/${EVENT_ID}/reminders`,
    `DELETE ${ROOT}/events/${EVENT_ID}/reminders/r-1`,
    `POST ${ROOT}/events/${EVENT_ID}/call`,
    `POST ${ROOT}/events/${EVENT_ID}/call`,
    `GET ${ROOT}/events/rules/effective`,
  ]);
  assert.deepEqual(JSON.parse(String(requests[0]!.init.body)), { response: 'GOING' });
  assert.deepEqual(JSON.parse(String(requests[4]!.init.body)), { offsetMinutes: 60 });
  assert.deepEqual(JSON.parse(String(requests[6]!.init.body)), { mode: 'CALL', callType: 'VIDEO' });
  // NOTIFY carries no call type.
  assert.deepEqual(JSON.parse(String(requests[7]!.init.body)), { mode: 'NOTIFY' });
});

test('events client turns error bodies into EventsApiError with the server message', async () => {
  const { fetchImpl } = recordingFetch([
    jsonResponse(409, { status: 409, error: 'CONFLICT', message: 'This event has already started', path: '/x' }),
    new Response('gateway down', { status: 502, statusText: 'Bad Gateway' }),
  ]);
  const client = createEventsClient(fetchImpl, ROOT);

  await assert.rejects(client.answer(EVENT_ID, 'MAYBE'), (err: unknown) => {
    assert.ok(err instanceof EventsApiError);
    assert.equal(err.status, 409);
    assert.equal(err.message, 'This event has already started');
    return true;
  });
  await assert.rejects(client.getEvent(EVENT_ID), (err: unknown) => {
    assert.ok(err instanceof EventsApiError);
    assert.equal(err.status, 502);
    assert.equal(err.message, 'Unable to load the event.');
    return true;
  });
});

// ---------- Phase and permissions ----------

test('eventPhase and the change windows follow the server rules', () => {
  const at = (iso: string) => Date.parse(iso);
  assert.equal(eventPhase(EVENT, at('2026-12-27T17:59:00Z')), 'upcoming');
  assert.equal(eventPhase(EVENT, at('2026-12-27T18:00:00Z')), 'live');
  assert.equal(eventPhase(EVENT, at('2026-12-27T21:00:00Z')), 'past');
  assert.equal(eventPhase({ ...EVENT, status: 'CANCELLED' }, NOW), 'cancelled');
  // No end: over when it starts, as Events Service decides.
  assert.equal(eventPhase({ ...EVENT, endsAt: null }, at('2026-12-27T18:00:01Z')), 'past');

  assert.equal(isBeforeStart(EVENT, NOW), true);
  assert.equal(isBeforeStart(EVENT, at('2026-12-27T19:00:00Z')), false);
  assert.equal(isScheduledAndNotOver(EVENT, at('2026-12-27T19:00:00Z')), true, 'can still call the group while it runs');
  assert.equal(isScheduledAndNotOver({ ...EVENT, status: 'CANCELLED' }, NOW), false);
});

test('canManageEvent: organiser, owner or admin only', () => {
  assert.equal(canManageEvent(EVENT, ORGANISER_ID, 'MEMBER'), true);
  assert.equal(canManageEvent(EVENT, MEMBER_ID, 'OWNER'), true);
  assert.equal(canManageEvent(EVENT, MEMBER_ID, 'ADMIN'), true);
  assert.equal(canManageEvent(EVENT, MEMBER_ID, 'MEMBER'), false);
  assert.equal(canManageEvent(EVENT, MEMBER_ID, null), false);
  assert.equal(canManageEvent(EVENT, null, 'OWNER'), false);
});

test('RSVP helpers: labels, counts text and instant count updates', () => {
  assert.equal(describeRsvpCounts({ going: 3, maybe: 1, notGoing: 2 }), "3 going · 1 maybe · 2 can't go");
  assert.equal(describeRsvpCounts({ going: 0, maybe: 0, notGoing: 0 }), 'No answers yet');
  assert.deepEqual(applyRsvpChange({ going: 3, maybe: 1, notGoing: 0 }, 'MAYBE', 'GOING'), { going: 4, maybe: 0, notGoing: 0 });
  assert.deepEqual(applyRsvpChange({ going: 0, maybe: 0, notGoing: 0 }, 'GOING', null), { going: 0, maybe: 0, notGoing: 0 });
  assert.equal(eventPath(EVENT_ID), `/events/${EVENT_ID}`);
});

// ---------- Form ----------

function form(patch: Partial<EventFormValues> = {}): EventFormValues {
  return {
    title: 'Movie night',
    description: '',
    location: '',
    startsAt: toLocalInputValue(new Date(NOW + 2 * HOUR).toISOString()),
    endsAt: '',
    ...patch,
  };
}

test('local datetime input values round-trip and reject impossible dates', () => {
  const iso = '2026-12-27T18:30:00.000Z';
  const local = toLocalInputValue(iso);
  assert.match(local, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);
  assert.equal(fromLocalInputValue(local), iso);
  assert.equal(fromLocalInputValue(''), null);
  assert.equal(fromLocalInputValue('2026-02-31T10:00'), null);
  assert.equal(fromLocalInputValue('tomorrow'), null);
  assert.equal(toLocalInputValue(null), '');

  const start = fromLocalInputValue(defaultStartValue(NOW))!;
  assert.ok(Date.parse(start) - NOW >= HOUR, 'default start is at least an hour away');
  assert.equal(new Date(start).getMinutes(), 0, 'on the hour');

  const values = eventToFormValues(EVENT);
  assert.equal(values.description, 'Bring snacks');
  assert.equal(fromLocalInputValue(values.endsAt), new Date(EVENT.endsAt!).toISOString());
});

test('validateEventForm mirrors the server checks and builds the request', () => {
  const ok = validateEventForm(form({ title: '  Movie night ', location: '  ', description: ' Bring snacks ' }), NOW);
  assert.equal(ok.isValid, true);
  assert.deepEqual(
    { ...ok.request, startsAt: undefined },
    { title: 'Movie night', description: 'Bring snacks', location: null, latitude: null, longitude: null, startsAt: undefined, endsAt: null },
  );

  const pinned = validateEventForm(form({ point: { lat: 12.95, lng: 77.58 } }), NOW).request;
  assert.deepEqual([pinned?.latitude, pinned?.longitude], [12.95, 77.58]);

  assert.equal(validateEventForm(form({ title: '   ' }), NOW).fieldErrors.title, 'Give the event a title.');
  assert.match(validateEventForm(form({ title: 'x'.repeat(201) }), NOW).fieldErrors.title ?? '', /at most 200/);
  assert.match(validateEventForm(form({ location: 'x'.repeat(501) }), NOW).fieldErrors.location ?? '', /at most 500/);
  assert.equal(validateEventForm(form({ startsAt: '' }), NOW).fieldErrors.startsAt, 'Choose when the event starts.');
  assert.equal(
    validateEventForm(form({ startsAt: toLocalInputValue(new Date(NOW - HOUR).toISOString()) }), NOW).fieldErrors.startsAt,
    'The start must be in the future.',
  );
  const start = form().startsAt;
  assert.equal(validateEventForm(form({ endsAt: start }), NOW).fieldErrors.endsAt, 'The end must be after the start.');
  const withEnd = validateEventForm(form({ endsAt: toLocalInputValue(new Date(NOW + 4 * HOUR).toISOString()) }), NOW);
  assert.equal(withEnd.isValid, true);
  assert.equal(withEnd.request?.endsAt, new Date(NOW + 4 * HOUR).toISOString());
});

// ---------- Reminders ----------

test('reminder offsets: labels, units and the checks before adding', () => {
  assert.equal(formatReminderOffset(0), 'When it starts');
  assert.equal(formatReminderOffset(10), '10 minutes before');
  assert.equal(formatReminderOffset(60), '1 hour before');
  assert.equal(formatReminderOffset(90), '1 hour 30 minutes before');
  assert.equal(formatReminderOffset(1440), '1 day before');
  assert.equal(formatReminderOffset(1500), '1 day 1 hour before');
  assert.equal(formatReminderOffset(10_080), '1 week before');
  assert.equal(toOffsetMinutes(2, 'hours'), 120);
  assert.equal(toOffsetMinutes(3, 'days'), 4320);

  const startsAt = new Date(NOW + 2 * HOUR).toISOString();
  assert.equal(reminderOffsetError(60, startsAt, [], NOW), null);
  assert.equal(reminderOffsetError(60, startsAt, [60], NOW), 'There is already a reminder at that time.');
  assert.equal(reminderOffsetError(180, startsAt, [], NOW), 'That time has already passed.');
  assert.equal(reminderOffsetError(43_201, startsAt, [], NOW), 'A reminder can be at most 30 days before the start.');
  assert.equal(reminderOffsetError(1.5, startsAt, [], NOW), 'A reminder can be at most 30 days before the start.');
});

// ---------- Display ----------

test('schedule, date tile and starts-in text', () => {
  const opts = { locale: 'en-GB', timeZone: 'UTC' };
  // ICU versions differ on the comma after the weekday.
  assert.match(formatEventSchedule(EVENT, opts), /^Sun,? 27 Dec 2026 · 18:00 – 21:00$/);
  assert.match(formatEventSchedule({ ...EVENT, endsAt: null }, opts), /^Sun,? 27 Dec 2026 · 18:00$/);
  assert.match(formatEventSchedule({ ...EVENT, endsAt: '2026-12-28T02:00:00Z' }, opts), /27 Dec.*18:00 – .*28 Dec.*02:00/);
  assert.deepEqual(dateTileParts(EVENT.startsAt, opts), { month: 'Dec', day: '27' });

  assert.equal(formatStartsIn(new Date(NOW + 5 * 60_000).toISOString(), NOW), 'in 5 minutes');
  assert.equal(formatStartsIn(new Date(NOW + 3 * HOUR).toISOString(), NOW), 'in 3 hours');
  assert.equal(formatStartsIn(new Date(NOW + 72 * HOUR).toISOString(), NOW), 'in 3 days');
  assert.equal(formatStartsIn(new Date(NOW).toISOString(), NOW), 'starting now');
  assert.equal(formatStartsIn(new Date(NOW - HOUR).toISOString(), NOW), '');
});

// ---------- Notifications ----------

test('parseEventNotice reads event notifications and ignores the rest', () => {
  const callNotice = parseEventNotice({
    id: 'n-9',
    notificationType: 'EVENT_CALL',
    title: 'Event call',
    message: 'Join now: Movie night',
    data: { eventId: EVENT_ID, groupId: GROUP_ID, title: 'Movie night', calledBy: ORGANISER_ID },
  });
  assert.deepEqual(callNotice, {
    type: 'EVENT_CALL',
    eventId: EVENT_ID,
    groupId: GROUP_ID,
    eventTitle: 'Movie night',
    title: 'Event call',
    message: 'Join now: Movie night',
    notificationId: 'n-9',
  });
  assert.equal(parseEventNotice({ notificationType: 'EVENT_REMINDER', data: { eventId: EVENT_ID } })?.type, 'EVENT_REMINDER');
  assert.equal(parseEventNotice({ notificationType: 'CALL_RINGING', data: { eventId: EVENT_ID } }), null);
  assert.equal(parseEventNotice({ notificationType: 'EVENT_CREATED', data: {} }), null, 'needs the event ID');
  assert.equal(parseEventNotice(null), null);
});

test('the notification socket hands every notification to onNotification, calls to onSignal', () => {
  let socket: WebSocketLike | null = null;
  const notifications: string[] = [];
  const signals: string[] = [];
  const stream = new CallSignalSocket({
    resolveUrl: async () => 'wss://gw/ws/notifications?token=t',
    onSignal: (signal) => signals.push(signal.kind),
    onNotification: (n) => notifications.push(n.notificationType ?? '?'),
    createSocket: () => {
      socket = { onopen: null, onmessage: null, onclose: null, onerror: null, close: () => undefined };
      return socket;
    },
    setTimer: () => 0,
    clearTimer: () => undefined,
  });
  stream.start();
  return new Promise<void>((resolve) => {
    setImmediate(() => {
      assert.ok(socket);
      socket!.onmessage?.({ data: JSON.stringify({ notificationType: 'EVENT_CALL', data: { eventId: EVENT_ID } }) });
      socket!.onmessage?.({
        data: JSON.stringify({ notificationType: 'CALL_ENDED', data: { callId: 'c-1', groupId: GROUP_ID } }),
      });
      socket!.onmessage?.({ data: 'not json' });
      assert.deepEqual(notifications, ['EVENT_CALL', 'CALL_ENDED']);
      assert.deepEqual(signals, ['ended']);
      assert.equal(parseNotificationPayload('[1,2]'), null);
      stream.stop();
      resolve();
    });
  });
});
