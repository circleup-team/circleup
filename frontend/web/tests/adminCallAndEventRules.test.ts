import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer, type ViteDevServer } from 'vite';
import { createAdminClient, serviceRulesPath } from '../src/features/admin/adminClient.ts';
import {
  describeCallScope,
  filterAdminCalls,
  formatElapsed,
  isLongRinging,
  summarizeAdminCalls,
  DEFAULT_CALL_FILTERS,
} from '../src/features/admin/adminCallsLogic.ts';
import { ADMIN_NAV_ITEMS, resolveSectionFromPath } from '../src/features/admin/adminNav.ts';
import {
  CALL_RULES_CONFIG,
  EVENT_RULES_CONFIG,
  findRuleRow,
  formatRuleValue,
  resolveEffectiveRules,
  sortRuleRows,
  toRuleForm,
  validateRuleForm,
} from '../src/features/admin/serviceRules.ts';
import {
  AdminApiError,
  type AdminCallDto,
  type CallRuleDto,
  type EventRuleDto,
} from '../src/features/admin/types.ts';

const ADMIN_ID = '99999999-9999-4999-8999-999999999999';
const CALLER = '44444444-4444-4444-8444-444444444444';
const ANNA = '55555555-5555-4555-8555-555555555555';
const NOW = Date.parse('2026-12-23T10:00:00Z');

function callRule(partial: Partial<CallRuleDto> & Pick<CallRuleDto, 'scope' | 'scopeId'>): CallRuleDto {
  return {
    id: `${partial.scope}-${partial.scopeId}`,
    callsEnabled: null,
    maxParticipants: null,
    maxDurationMinutes: null,
    videoAllowed: null,
    directCallsEnabled: null,
    updatedBy: ADMIN_ID,
    updatedAt: '2026-12-22T10:00:00Z',
    ...partial,
  };
}

const GLOBAL_CALL = callRule({
  scope: 'GLOBAL',
  scopeId: 'GLOBAL',
  callsEnabled: true,
  maxParticipants: 8,
  maxDurationMinutes: 60,
  videoAllowed: true,
  directCallsEnabled: true,
});

function call(partial: Partial<AdminCallDto> & Pick<AdminCallDto, 'callId'>): AdminCallDto {
  return {
    groupId: '22222222-2222-4222-8222-222222222222',
    type: 'AUDIO',
    status: 'ACTIVE',
    startedBy: CALLER,
    eventId: null,
    region: 'IN-KL',
    orgId: null,
    startedAt: '2026-12-23T09:50:00Z',
    participantIds: [CALLER],
    ...partial,
  };
}

const CALLS: AdminCallDto[] = [
  call({
    callId: 'c1111111-1111-4111-8111-111111111111',
    type: 'VIDEO',
    participantIds: [CALLER, ANNA],
    orgId: 'college-a',
  }),
  call({
    callId: 'c2222222-2222-4222-8222-222222222222',
    groupId: '33333333-3333-4333-8333-333333333333',
    status: 'RINGING',
    participantIds: [],
    region: 'EU',
    startedAt: '2026-12-23T09:58:30Z',
    eventId: '77777777-7777-4777-8777-777777777777',
  }),
];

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

test('admin client calls the Call and Events Service admin routes', async () => {
  const eventRow: EventRuleDto = {
    id: 'e1',
    scope: 'ORG',
    scopeId: 'college a/b',
    eventsEnabled: null,
    maxUpcomingEventsPerGroup: 5,
    maxRemindersPerEvent: 0,
    updatedBy: ADMIN_ID,
    updatedAt: '2026-12-22T10:00:00Z',
  };
  const { requests, fetchImpl } = recordingFetch([
    jsonResponse(200, { items: [GLOBAL_CALL], total: 1 }),
    jsonResponse(200, GLOBAL_CALL),
    jsonResponse(200, callRule({ scope: 'REGION', scopeId: 'IN-KL', maxParticipants: 4 })),
    jsonResponse(200, { items: [eventRow], total: 1 }),
    jsonResponse(200, eventRow),
    jsonResponse(200, { items: CALLS, total: 2 }),
    jsonResponse(200, { items: [], total: 0 }),
  ]);
  const client = createAdminClient(fetchImpl, 'https://localhost:9443/api/v1/');

  assert.equal((await client.listCallRules()).total, 1);
  await client.updateCallRules('GLOBAL', 'ignored', {
    callsEnabled: true,
    maxParticipants: 8,
    maxDurationMinutes: 60,
    videoAllowed: false,
    directCallsEnabled: true,
  });
  await client.updateCallRules('REGION', '  IN-KL ', {
    callsEnabled: null,
    maxParticipants: 4,
    maxDurationMinutes: null,
    videoAllowed: null,
    directCallsEnabled: null,
  });
  assert.equal((await client.listEventRules()).items[0]?.scopeId, 'college a/b');
  await client.updateEventRules('ORG', 'college a/b', {
    eventsEnabled: null,
    maxUpcomingEventsPerGroup: 5,
    maxRemindersPerEvent: 0,
  });
  assert.equal((await client.listActiveCalls(200)).items.length, 2);
  await client.listActiveCalls();

  assert.deepEqual(
    requests.map((r) => `${r.init.method ?? 'GET'} ${r.url.replace('https://localhost:9443', '')}`),
    [
      'GET /api/v1/admin/call/rules',
      'PUT /api/v1/admin/call/rules/GLOBAL/GLOBAL',
      'PUT /api/v1/admin/call/rules/REGION/IN-KL',
      'GET /api/v1/admin/events/rules',
      'PUT /api/v1/admin/events/rules/ORG/college%20a%2Fb',
      'GET /api/v1/admin/calls/active?limit=200',
      'GET /api/v1/admin/calls/active',
    ],
  );
  // The PUT replaces the whole row, so unset rules are sent as null rather than left out.
  assert.deepEqual(JSON.parse(String(requests[2]!.init.body)), {
    callsEnabled: null,
    maxParticipants: 4,
    maxDurationMinutes: null,
    videoAllowed: null,
    directCallsEnabled: null,
  });
  assert.deepEqual(JSON.parse(String(requests[4]!.init.body)), {
    eventsEnabled: null,
    maxUpcomingEventsPerGroup: 5,
    maxRemindersPerEvent: 0,
  });
});

test('admin client turns service errors into AdminApiError with the service message', async () => {
  const { fetchImpl } = recordingFetch([
    jsonResponse(400, {
      status: 400,
      error: 'Bad Request',
      message: 'GLOBAL rules must set every call rule',
      path: '/api/v1/admin/call/rules/GLOBAL/GLOBAL',
    }),
    jsonResponse(403, { error: 'FORBIDDEN', message: 'Admin role required' }),
    new Response('upstream down', { status: 502, statusText: 'Bad Gateway' }),
  ]);
  const client = createAdminClient(fetchImpl, 'https://gw.example.com');

  await assert.rejects(
    client.updateCallRules('GLOBAL', '', {
      callsEnabled: true,
      maxParticipants: null,
      maxDurationMinutes: 60,
      videoAllowed: true,
      directCallsEnabled: true,
    }),
    (err: unknown) =>
      err instanceof AdminApiError && err.status === 400 && err.message === 'GLOBAL rules must set every call rule',
  );
  await assert.rejects(
    client.listActiveCalls(),
    (err: unknown) => err instanceof AdminApiError && err.status === 403 && err.message === 'Admin role required',
  );
  await assert.rejects(
    client.listEventRules(),
    (err: unknown) => err instanceof AdminApiError && err.status === 502 && err.message === 'Unable to load event rules.',
  );
});

test('serviceRulesPath always uses GLOBAL as the GLOBAL scope ID and encodes others', () => {
  assert.equal(serviceRulesPath('GLOBAL', ''), 'GLOBAL/GLOBAL');
  assert.equal(serviceRulesPath('GLOBAL', 'anything'), 'GLOBAL/GLOBAL');
  assert.equal(serviceRulesPath('REGION', ' IN-KL '), 'REGION/IN-KL');
  assert.equal(serviceRulesPath('ORG', 'a/b?c'), 'ORG/a%2Fb%3Fc');
});

test('GLOBAL needs every rule; REGION and ORG need an ID and at least one rule', () => {
  const fields = CALL_RULES_CONFIG.fields;

  const missing = validateRuleForm(fields, 'GLOBAL', '', {
    callsEnabled: 'true',
    maxParticipants: '',
    maxDurationMinutes: '60',
    videoAllowed: '',
    directCallsEnabled: '',
  });
  assert.equal(missing.ok, false);
  assert.equal(missing.errors.maxParticipants, 'Required for GLOBAL.');
  assert.equal(missing.errors.videoAllowed, 'Required for GLOBAL.');
  assert.equal(missing.errors.directCallsEnabled, 'Required for GLOBAL.');
  assert.equal(missing.errors.scopeId, undefined);

  const global = validateRuleForm(fields, 'GLOBAL', '', {
    callsEnabled: 'false',
    maxParticipants: '12',
    maxDurationMinutes: '90',
    videoAllowed: 'true',
    directCallsEnabled: 'false',
  });
  assert.equal(global.ok, true);
  assert.deepEqual(global.values, {
    callsEnabled: false,
    maxParticipants: 12,
    maxDurationMinutes: 90,
    videoAllowed: true,
    directCallsEnabled: false,
  });

  const blank = toRuleForm(fields, null);
  const noId = validateRuleForm(fields, 'REGION', '   ', { ...blank, maxParticipants: '4' });
  assert.equal(noId.errors.scopeId, 'Enter a region code.');
  assert.equal(validateRuleForm(fields, 'ORG', '', blank).errors.scopeId, 'Enter an organization ID.');
  assert.match(String(validateRuleForm(fields, 'ORG', 'x'.repeat(129), { ...blank, videoAllowed: 'false' }).errors.scopeId), /128/);

  const empty = validateRuleForm(fields, 'ORG', 'college-a', blank);
  assert.equal(empty.ok, false);
  assert.match(String(empty.errors.form), /at least one rule/);

  const partial = validateRuleForm(fields, 'REGION', ' IN-KL ', { ...blank, videoAllowed: 'false' });
  assert.equal(partial.ok, true);
  assert.deepEqual(partial.values, {
    callsEnabled: null,
    maxParticipants: null,
    maxDurationMinutes: null,
    videoAllowed: false,
    directCallsEnabled: null,
  });
});

test('numbers must be whole and at least the minimum each service enforces', () => {
  const call = CALL_RULES_CONFIG.fields;
  const blank = toRuleForm(call, null);
  assert.equal(
    validateRuleForm(call, 'REGION', 'EU', { ...blank, maxParticipants: '1' }).errors.maxParticipants,
    'Must be at least 2.',
  );
  assert.equal(
    validateRuleForm(call, 'REGION', 'EU', { ...blank, maxDurationMinutes: '0' }).errors.maxDurationMinutes,
    'Must be at least 1.',
  );
  for (const bad of ['2.5', '1e3', 'ten', '-4']) {
    const result = validateRuleForm(call, 'REGION', 'EU', { ...blank, maxParticipants: bad });
    assert.ok(result.errors.maxParticipants, `expected ${bad} to be refused`);
    assert.equal(result.errors.form, undefined, 'a bad number is reported on its field only');
  }

  const events = EVENT_RULES_CONFIG.fields;
  const ev = toRuleForm(events, null);
  const zeroReminders = validateRuleForm(events, 'ORG', 'college-a', { ...ev, maxRemindersPerEvent: '0' });
  assert.equal(zeroReminders.ok, true, '0 reminders turns reminders off and is allowed');
  assert.equal(zeroReminders.values.maxRemindersPerEvent, 0);
  assert.equal(
    validateRuleForm(events, 'ORG', 'college-a', { ...ev, maxUpcomingEventsPerGroup: '0' }).errors
      .maxUpcomingEventsPerGroup,
    'Must be at least 1.',
  );
});

test('effective rules take each rule from ORG, then REGION, then GLOBAL, then the default', () => {
  const rows = [
    callRule({ scope: 'ORG', scopeId: 'college-a', videoAllowed: false }),
    callRule({ scope: 'REGION', scopeId: 'IN-KL', maxParticipants: 4, videoAllowed: true }),
    { ...GLOBAL_CALL, maxDurationMinutes: null },
  ];

  const resolved = resolveEffectiveRules(CALL_RULES_CONFIG, rows, {
    regionCode: ' IN-KL ',
    orgId: 'college-a',
  });
  assert.deepEqual(
    resolved.map((r) => [r.key, r.value, r.source, r.sourceId]),
    [
      ['callsEnabled', true, 'GLOBAL', null],
      ['maxParticipants', 4, 'REGION', 'IN-KL'],
      ['maxDurationMinutes', 60, 'DEFAULT', null],
      ['videoAllowed', false, 'ORG', 'college-a'],
      ['directCallsEnabled', true, 'GLOBAL', null],
    ],
  );

  // IDs are matched exactly, as the services do: a different case is a different region.
  const otherCase = resolveEffectiveRules(CALL_RULES_CONFIG, rows, { regionCode: 'in-kl' });
  assert.equal(otherCase.find((r) => r.key === 'maxParticipants')?.source, 'GLOBAL');

  const nothingStored = resolveEffectiveRules(EVENT_RULES_CONFIG, [], {});
  assert.deepEqual(
    nothingStored.map((r) => [r.key, r.value, r.source]),
    [
      ['eventsEnabled', true, 'DEFAULT'],
      ['maxUpcomingEventsPerGroup', 20, 'DEFAULT'],
      ['maxRemindersPerEvent', 3, 'DEFAULT'],
    ],
  );
});

test('rule rows sort GLOBAL, REGION, ORG and are found by scope and trimmed ID', () => {
  const rows = sortRuleRows([
    callRule({ scope: 'ORG', scopeId: 'b-org', callsEnabled: false }),
    callRule({ scope: 'REGION', scopeId: 'US' }),
    GLOBAL_CALL,
    callRule({ scope: 'ORG', scopeId: 'a-org' }),
    callRule({ scope: 'REGION', scopeId: 'EU' }),
  ]);
  assert.deepEqual(
    rows.map((r) => `${r.scope}:${r.scopeId}`),
    ['GLOBAL:GLOBAL', 'REGION:EU', 'REGION:US', 'ORG:a-org', 'ORG:b-org'],
  );
  assert.equal(findRuleRow(rows, 'GLOBAL', 'whatever'), GLOBAL_CALL);
  assert.equal(findRuleRow(rows, 'ORG', ' b-org ')?.callsEnabled, false);
  assert.equal(findRuleRow(rows, 'REGION', 'IN'), undefined);

  assert.deepEqual(toRuleForm(CALL_RULES_CONFIG.fields, rows[0]), {
    callsEnabled: 'true',
    maxParticipants: '8',
    maxDurationMinutes: '60',
    videoAllowed: 'true',
    directCallsEnabled: 'true',
  });
  const [calls, max, , video] = CALL_RULES_CONFIG.fields;
  assert.equal(formatRuleValue(calls!, false), 'Disabled');
  assert.equal(formatRuleValue(max!, 8), '8 people');
  assert.equal(formatRuleValue(video!, false), 'Audio only');
  assert.equal(formatRuleValue(video!, null), 'Inherits');
  const [, upcoming, reminders] = EVENT_RULES_CONFIG.fields;
  assert.equal(formatRuleValue(upcoming!, 1), '1 event');
  assert.equal(formatRuleValue(upcoming!, 20), '20 events');
  assert.equal(formatRuleValue(reminders!, 0), '0 reminders');
});

test('active calls filter by status, type and any ID, region or org', () => {
  assert.equal(filterAdminCalls(CALLS, DEFAULT_CALL_FILTERS).length, 2);
  assert.deepEqual(
    filterAdminCalls(CALLS, { ...DEFAULT_CALL_FILTERS, status: 'RINGING' }).map((c) => c.callId),
    [CALLS[1]!.callId],
  );
  assert.deepEqual(
    filterAdminCalls(CALLS, { ...DEFAULT_CALL_FILTERS, type: 'VIDEO' }).map((c) => c.callId),
    [CALLS[0]!.callId],
  );
  assert.equal(filterAdminCalls(CALLS, { ...DEFAULT_CALL_FILTERS, search: ' 5555 ' }).length, 1, 'participant');
  assert.equal(filterAdminCalls(CALLS, { ...DEFAULT_CALL_FILTERS, search: 'COLLEGE' }).length, 1, 'org');
  assert.equal(filterAdminCalls(CALLS, { ...DEFAULT_CALL_FILTERS, search: '7777' }).length, 1, 'event');
  assert.equal(filterAdminCalls(CALLS, { ...DEFAULT_CALL_FILTERS, search: '3333' }).length, 1, 'group');
  assert.equal(
    filterAdminCalls(CALLS, { status: 'ACTIVE', type: 'AUDIO', search: '' }).length,
    0,
  );
});

test('active call totals, elapsed time and long ringing', () => {
  assert.deepEqual(summarizeAdminCalls(CALLS, 5), {
    open: 5,
    active: 1,
    ringing: 1,
    video: 1,
    participants: 2,
  });
  assert.equal(summarizeAdminCalls(CALLS, 0).open, 2, 'never fewer than were loaded');

  assert.equal(formatElapsed('2026-12-23T09:59:15Z', NOW), '45s');
  assert.equal(formatElapsed('2026-12-23T09:48:00Z', NOW), '12m');
  assert.equal(formatElapsed('2026-12-23T08:55:00Z', NOW), '1h 05m');
  assert.equal(formatElapsed('2026-12-23T10:00:30Z', NOW), '0s', 'clock skew never shows negative');
  assert.equal(formatElapsed('not a date', NOW), '—');

  assert.equal(isLongRinging(CALLS[1]!, NOW), true, 'rang for 90 s');
  assert.equal(isLongRinging({ ...CALLS[1]!, startedAt: '2026-12-23T09:59:30Z' }, NOW), false);
  assert.equal(isLongRinging(CALLS[0]!, NOW), false, 'an active call is never "ringing long"');

  assert.equal(describeCallScope(CALLS[0]!), 'IN-KL · college-a');
  assert.equal(describeCallScope(CALLS[1]!), 'EU');
});

test('admin nav resolves each section from its path, and only from its own path', () => {
  assert.deepEqual(
    ADMIN_NAV_ITEMS.map((item) => item.id),
    [
      'users', 'auth-rules', 'location-rules', 'groups', 'reports', 'rules',
      'call-rules', 'chat-rules', 'event-rules', 'expense-rules', 'payment-rules', 'media-rules', 'calls',
    ],
  );
  assert.equal(resolveSectionFromPath('/admin'), 'groups');
  assert.equal(resolveSectionFromPath('/admin/reports'), 'reports');
  assert.equal(resolveSectionFromPath('/admin/rules/'), 'rules');
  assert.equal(resolveSectionFromPath('/admin/call-rules'), 'call-rules');
  assert.equal(resolveSectionFromPath('/admin/chat-rules'), 'chat-rules');
  assert.equal(resolveSectionFromPath('/admin/event-rules'), 'event-rules');
  assert.equal(resolveSectionFromPath('/admin/expense-rules'), 'expense-rules');
  assert.equal(resolveSectionFromPath('/admin/media-rules'), 'media-rules');
  assert.equal(resolveSectionFromPath('/admin/calls'), 'calls');
  assert.equal(resolveSectionFromPath('/admin/calls/abc'), 'calls');
  assert.equal(resolveSectionFromPath('/admin/callsX'), 'groups');
});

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

const loadAdmin = () => vite.ssrLoadModule('/src/features/admin/index.ts');
const noop = () => undefined;

test('AdminActiveCallsView shows totals, both calls and a cut-short notice', async () => {
  const { AdminActiveCallsView } = await loadAdmin();
  const html = renderToStaticMarkup(
    React.createElement(AdminActiveCallsView, {
      calls: CALLS,
      total: 3,
      nowMs: NOW,
      filters: DEFAULT_CALL_FILTERS,
      onFiltersChange: noop,
      onInspect: noop,
    }),
  );

  assert.match(html, /Open calls/);
  assert.match(html, /People in calls/);
  assert.match(html, /Showing the newest 2 of 3 open calls/);
  assert.match(html, /c1111111…/);
  assert.match(html, /c2222222…/);
  assert.match(html, /IN-KL · college-a/);
  assert.match(html, /10m/);
  assert.match(html, />Event</);
  // The long-ringing call is flagged in red.
  assert.match(html, /cu-badge-danger[^>]*>Ringing/);
});

test('AdminActiveCallsView explains an empty platform and an over-filtered list', async () => {
  const { AdminActiveCallsView } = await loadAdmin();
  const none = renderToStaticMarkup(
    React.createElement(AdminActiveCallsView, {
      calls: [],
      total: 0,
      nowMs: NOW,
      filters: DEFAULT_CALL_FILTERS,
      onFiltersChange: noop,
      onInspect: noop,
    }),
  );
  assert.match(none, /No calls right now/);
  assert.doesNotMatch(none, /Clear filters/);

  const filtered = renderToStaticMarkup(
    React.createElement(AdminActiveCallsView, {
      calls: CALLS,
      total: 2,
      nowMs: NOW,
      filters: { ...DEFAULT_CALL_FILTERS, search: 'nothing-matches' },
      onFiltersChange: noop,
      onInspect: noop,
    }),
  );
  assert.match(filtered, /No calls match the filters/);
  assert.match(filtered, /Clear filters/);
});

test('AdminCallDetails lists everyone in the call and marks the caller', async () => {
  const { AdminCallDetails } = await loadAdmin();
  const html = renderToStaticMarkup(React.createElement(AdminCallDetails, { call: CALLS[0], nowMs: NOW }));
  assert.match(html, new RegExp(`${CALLER} \\(caller\\)`));
  assert.match(html, new RegExp(ANNA));
  assert.match(html, /In call \(2\)/);

  const ringing = renderToStaticMarkup(React.createElement(AdminCallDetails, { call: CALLS[1], nowMs: NOW }));
  assert.match(ringing, /Nobody has joined yet/);
  assert.match(ringing, /Event ID/);
});
