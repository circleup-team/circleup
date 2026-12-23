import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer, type ViteDevServer } from 'vite';
import type { AuthSession, KeyValueStorage } from '../src/shared/auth/index.ts';
import type { ActiveCallDto } from '../src/features/calls/index.ts';
import type { EventDto, EventsClient, ReminderDto, RsvpDto } from '../src/features/events/index.ts';

class MemoryStorage implements KeyValueStorage {
  private readonly store = new Map<string, string>();
  getItem(key: string): string | null {
    return this.store.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.store.set(key, value);
  }
  removeItem(key: string): void {
    this.store.delete(key);
  }
}

const GROUP_ID = '22222222-2222-4222-8222-222222222222';
const EVENT_ID = '55555555-5555-4555-8555-555555555555';
const ORGANISER_ID = '44444444-4444-4444-8444-444444444444';
const SELF_ID = '11111111-1111-4111-8111-111111111111';
const NOW = Date.parse('2026-12-22T10:00:00Z');

const SESSION: AuthSession = {
  accessToken: 'header.payload.sig',
  refreshToken: 'mock-refresh-token-001',
  tokenType: 'Bearer',
  expiresAtMs: Date.UTC(2030, 0, 1),
  user: {
    id: SELF_ID,
    name: 'Riya Patel',
    email: 'riya@example.com',
    phone: '+919876543210',
    region: 'in-south',
    orgId: null,
    role: 'USER',
    status: 'ACTIVE',
    avatarUrl: null,
    createdAt: '2026-12-20T10:00:00Z',
  },
};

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
  rsvpCounts: { going: 3, maybe: 1, notGoing: 2 },
  myRsvp: 'GOING',
};

let vite: ViteDevServer;

test.before(async () => {
  vite = await createServer({
    server: { middlewareMode: true },
    appType: 'custom',
    optimizeDeps: { noDiscovery: true },
  });
});

test.after(async () => {
  await vite.close();
});

const noop = () => undefined;
const load = () => vite.ssrLoadModule('/src/features/events/index.ts');

test('EventListView shows date, title, place, answer and counts, or an empty state', async () => {
  const { EventListView } = await load();
  const html = renderToStaticMarkup(
    React.createElement(EventListView, {
      events: [EVENT, { ...EVENT, eventId: 'e-2', title: 'Hike', status: 'CANCELLED', myRsvp: null }],
      onOpen: noop,
      groupNames: new Map([[GROUP_ID, 'Weekend Trekkers']]),
      nowMs: NOW,
    }),
  );
  assert.match(html, /aria-label="Open event Movie night"/);
  assert.match(html, /Riya&#x27;s place · Weekend Trekkers/);
  assert.match(html, /3 going · 1 maybe · 2 can&#x27;t go/);
  assert.match(html, /in 5 days/);
  assert.match(html, />Going</, 'the viewer answer');
  assert.match(html, /cu-event-row-cancelled/);
  assert.match(html, />Cancelled</);

  const empty = renderToStaticMarkup(
    React.createElement(EventListView, { events: [], onOpen: noop, emptyTitle: 'Nothing planned yet', nowMs: NOW }),
  );
  assert.match(empty, /Nothing planned yet/);
});

test('EventFormFields: title, start, end, location, description, and a group picker when asked', async () => {
  const { EventFormFields } = await load();
  const values = { title: 'Movie night', description: '', location: '', startsAt: '2026-12-27T18:00', endsAt: '' };
  const html = renderToStaticMarkup(
    React.createElement(EventFormFields, {
      values,
      fieldErrors: { startsAt: 'The start must be in the future.', groupId: 'Choose the group the event is for.' },
      onChange: noop,
      groupOptions: [
        { id: GROUP_ID, name: 'Weekend Trekkers' },
        { id: 'g-2', name: 'Book Club' },
      ],
      groupId: '',
      onGroupChange: noop,
    }),
  );
  assert.match(html, /Title/);
  assert.match(html, /type="datetime-local"[^>]*value="2026-12-27T18:00"/);
  assert.match(html, /Ends \(optional\)/);
  assert.match(html, /Location \(optional\)/);
  assert.match(html, /Description \(optional\)/);
  assert.match(html, /The start must be in the future\./);
  assert.match(html, /Weekend Trekkers/);
  assert.match(html, /Choose the group the event is for\./);

  const fixed = renderToStaticMarkup(React.createElement(EventFormFields, { values, fieldErrors: {}, onChange: noop }));
  assert.doesNotMatch(fixed, /Choose a group/, 'no picker when the group is known');
});

test('RsvpPanelView marks the chosen answer and closes after the start', async () => {
  const { RsvpPanelView } = await load();
  const open = renderToStaticMarkup(
    React.createElement(RsvpPanelView, { myRsvp: 'MAYBE', counts: EVENT.rsvpCounts, open: true, onAnswer: noop, onWithdraw: noop }),
  );
  assert.match(open, /role="group" aria-label="Are you going\?"/);
  assert.match(open, /aria-pressed="true"><span>Maybe</);
  assert.equal((open.match(/aria-pressed="false"/g) ?? []).length, 2);
  assert.match(open, /Clear answer/);
  assert.match(open, /You answered Maybe\./);
  assert.match(open, /<strong>3<\/strong> going/);

  const closed = renderToStaticMarkup(
    React.createElement(RsvpPanelView, {
      myRsvp: null,
      counts: EVENT.rsvpCounts,
      open: false,
      closedReason: 'Answers closed when the event started.',
      onAnswer: noop,
      onWithdraw: noop,
    }),
  );
  assert.equal((closed.match(/disabled=""/g) ?? []).length, 3);
  assert.match(closed, /Answers closed when the event started\./);
  assert.doesNotMatch(closed, /Clear answer/);
});

test('AttendeesView groups members by answer with names and the organiser badge', async () => {
  const { AttendeesView } = await load();
  const rsvps: RsvpDto[] = [
    { userId: ORGANISER_ID, response: 'GOING', respondedAt: '2026-12-20T10:00:00Z' },
    { userId: SELF_ID, response: 'GOING', respondedAt: '2026-12-21T10:00:00Z' },
    { userId: '66666666-6666-4666-8666-666666666666', response: 'NOT_GOING', respondedAt: '2026-12-21T11:00:00Z' },
  ];
  const html = renderToStaticMarkup(
    React.createElement(AttendeesView, {
      rsvps,
      names: new Map([
        [ORGANISER_ID, 'Arjun Mehta'],
        [SELF_ID, 'Riya Patel'],
      ]),
      selfId: SELF_ID,
      organiserId: ORGANISER_ID,
    }),
  );
  assert.match(html, /Going · 2/);
  assert.match(html, /Can&#x27;t go · 1/);
  assert.doesNotMatch(html, /Maybe ·/);
  assert.match(html, /Arjun Mehta/);
  assert.match(html, /Riya Patel \(You\)/);
  assert.match(html, /Member 66666666/, 'unknown members get a placeholder name');
  assert.match(html, />Organiser</);
  assert.match(html, />AM</);

  assert.match(renderToStaticMarkup(React.createElement(AttendeesView, { rsvps: [], names: new Map() })), /No one has answered yet/);
});

test('RemindersPanelView lists reminders and lets organisers add and remove them', async () => {
  const { RemindersPanelView } = await load();
  const reminders: ReminderDto[] = [
    { reminderId: 'r-1', eventId: EVENT_ID, offsetMinutes: 1440, remindAt: '2026-12-26T18:00:00Z', sentAt: null },
    { reminderId: 'r-2', eventId: EVENT_ID, offsetMinutes: 60, remindAt: '2026-12-27T17:00:00Z', sentAt: '2026-12-27T17:00:01Z' },
  ];
  const base = { reminders, startsAt: EVENT.startsAt, onAdd: noop, onRemove: noop, nowMs: NOW };

  const organiser = renderToStaticMarkup(React.createElement(RemindersPanelView, { ...base, canEdit: true, maxReminders: 3 }));
  assert.match(organiser, /1 day before/);
  assert.match(organiser, />Scheduled</);
  assert.match(organiser, />Sent</);
  assert.equal((organiser.match(/aria-label="Remove reminder/g) ?? []).length, 1, 'sent reminders cannot be removed');
  assert.match(organiser, /Add a reminder/);
  assert.match(organiser, /<option value="1440" disabled="">1 day before<\/option>/, 'taken presets are disabled');
  assert.match(organiser, /Custom\.\.\./);
  assert.match(organiser, /Reminders go to members who answered Going or Maybe/);

  const member = renderToStaticMarkup(React.createElement(RemindersPanelView, { ...base, canEdit: false, maxReminders: 3 }));
  assert.doesNotMatch(member, /Add a reminder/);
  assert.doesNotMatch(member, /Remove reminder/);

  const full = renderToStaticMarkup(React.createElement(RemindersPanelView, { ...base, canEdit: true, maxReminders: 2 }));
  assert.match(full, /the most reminders allowed \(2\)/);
  const off = renderToStaticMarkup(React.createElement(RemindersPanelView, { ...base, canEdit: true, maxReminders: 0 }));
  assert.match(off, /Reminders are turned off/);
});

test('EventCallPanelView: organisers call or notify; everyone can join a live call', async () => {
  const { EventCallPanelView } = await load();
  const base = { onCall: noop, onNotify: noop, onJoin: noop };

  const organiser = renderToStaticMarkup(
    React.createElement(EventCallPanelView, { ...base, isManager: true, callable: true, activeCall: null }),
  );
  assert.match(organiser, /aria-label="Call the group \(audio\)"/);
  assert.match(organiser, /aria-label="Call the group \(video\)"/);
  assert.match(organiser, /aria-label="Notify members to join now"/);

  const busy = renderToStaticMarkup(
    React.createElement(EventCallPanelView, { ...base, isManager: true, callable: true, activeCall: null, busy: 'NOTIFY' }),
  );
  assert.equal((busy.match(/disabled=""/g) ?? []).length, 3);

  const member = renderToStaticMarkup(
    React.createElement(EventCallPanelView, { ...base, isManager: false, callable: true, activeCall: null }),
  );
  assert.doesNotMatch(member, /Call the group \(/);
  assert.match(member, /You&#x27;ll get a ring when they do/);

  const live: ActiveCallDto = {
    callId: 'c-1',
    groupId: GROUP_ID,
    type: 'VIDEO',
    status: 'ACTIVE',
    startedBy: ORGANISER_ID,
    eventId: EVENT_ID,
    startedAt: '2026-12-27T18:00:00Z',
    endedAt: null,
    endReason: null,
    participantIds: [ORGANISER_ID, SELF_ID],
  };
  const joining = renderToStaticMarkup(
    React.createElement(EventCallPanelView, { ...base, isManager: false, callable: true, activeCall: live }),
  );
  assert.match(joining, /Video call · 2 in call/);
  assert.match(joining, /Join call/);

  const over = renderToStaticMarkup(
    React.createElement(EventCallPanelView, { ...base, isManager: true, callable: false, activeCall: null }),
  );
  assert.doesNotMatch(over, /Notify members/);
  assert.match(over, /while the event is scheduled and not over/);
});

test('EventJoinNowView offers to open the event', async () => {
  const { EventJoinNowView } = await load();
  const html = renderToStaticMarkup(
    React.createElement(EventJoinNowView, {
      notice: {
        type: 'EVENT_CALL',
        eventId: EVENT_ID,
        groupId: GROUP_ID,
        eventTitle: 'Movie night',
        title: 'Event call',
        message: 'Join now: Movie night',
        notificationId: 'n-1',
      },
      onOpen: noop,
      onDismiss: noop,
    }),
  );
  assert.match(html, /role="alertdialog"/);
  assert.match(html, /data-event-id="55555555-5555-4555-8555-555555555555"/);
  assert.match(html, /Join now: Movie night/);
  assert.match(html, /Open event/);
});

test('EventPage shows a loading state first, inside the app providers', async () => {
  const { AuthClient, AuthProvider } = await vite.ssrLoadModule('/src/shared/auth/index.ts');
  const { ToastProvider } = await vite.ssrLoadModule('/src/components/ui/index.ts');
  const { EventPage } = await load();
  const pending = new Promise<never>(() => undefined);
  const client = new Proxy({}, { get: () => () => pending }) as EventsClient;

  const html = renderToStaticMarkup(
    React.createElement(
      ToastProvider,
      null,
      React.createElement(
        AuthProvider,
        { client: new AuthClient({ storage: new MemoryStorage() }), initialSession: SESSION },
        React.createElement(EventPage, { eventId: EVENT_ID, onNavigate: noop, client }),
      ),
    ),
  );
  assert.match(html, /Loading event\.\.\./);
});

test('event routes: /events lists events, /events/:eventId opens one', async () => {
  const { matchRoute, NAV_ITEMS } = await vite.ssrLoadModule('/src/app/routes.tsx');
  const home = matchRoute('/events');
  assert.equal(home?.route.id, 'events');
  assert.equal(home?.route.requiresAuth, true);

  const detail = matchRoute(`/events/${EVENT_ID}`);
  assert.equal(detail?.route.id, 'events-detail');
  assert.deepEqual(detail?.params, { eventId: EVENT_ID });
  assert.equal(detail?.route.requiresAuth, true);
  assert.equal(detail?.route.showInNav, false);

  assert.ok(NAV_ITEMS.some((item: { path: string }) => item.path === '/events'));
  assert.equal(matchRoute(`/events/${EVENT_ID}/extra`), undefined);
});
