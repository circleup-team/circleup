import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer, type ViteDevServer } from 'vite';
import { awayState, callAgainIds, listCallPeople, ringAgainIds } from '../src/features/calls/callPeople.ts';
import { createCallsClient } from '../src/features/calls/callsClient.ts';
import { parseCallSignal } from '../src/features/calls/callSignals.ts';
import { answeredRing, RingLog } from '../src/features/calls/ringLog.ts';
import type { AwayMemberDto } from '../src/features/calls/types.ts';
import { eventPlaceLink, eventPlaceName } from '../src/features/events/eventLogic.ts';

const ME = '11111111-1111-4111-8111-111111111111';
const ANNA = '22222222-2222-4222-8222-222222222222';
const BEN = '33333333-3333-4333-8333-333333333333';
const NOW = Date.parse('2026-12-26T10:00:00Z');
const ago = (seconds: number) => new Date(NOW - seconds * 1000).toISOString();
const away = (userId: string, patch: Partial<AwayMemberDto>): AwayMemberDto => ({
  userId, rungAt: null, declinedAt: null, leftAt: null, ...patch,
});

let vite: ViteDevServer;
test.before(async () => {
  vite = await createServer({ server: { middlewareMode: true, hmr: false }, appType: 'custom', logLevel: 'error' });
});
test.after(async () => {
  await vite.close();
});

test('calls client: some members, ringing again, and everyone', async () => {
  const requests: { url: string; body: unknown }[] = [];
  const client = createCallsClient(async (url, init) => {
    requests.push({ url, body: JSON.parse(String(init?.body)) });
    return new Response(JSON.stringify({ rungUserIds: [ANNA] }), { status: 200 });
  }, 'https://x/api/v1');
  await client.startCall('g', 'VIDEO');
  await client.startCall('g', 'VIDEO', [ANNA]);
  assert.deepEqual(await client.ringCall('c', [ANNA]), [ANNA]);
  await client.ringCall('c');
  assert.deepEqual(requests.map((r) => r.body), [
    { type: 'VIDEO' },
    { type: 'VIDEO', memberIds: [ANNA] },
    { userIds: [ANNA] },
    {},
  ]);
  assert.equal(requests[2]!.url, 'https://x/api/v1/calls/c/ring');
});

test('the state of someone away is what happened to them last', () => {
  assert.equal(awayState(undefined, NOW), 'not-called');
  assert.equal(awayState(away(ANNA, { rungAt: ago(10) }), NOW), 'ringing');
  assert.equal(awayState(away(ANNA, { rungAt: ago(61) }), NOW), 'no-answer');
  assert.equal(awayState(away(ANNA, { rungAt: ago(10), declinedAt: ago(5) }), NOW), 'declined');
  assert.equal(awayState(away(ANNA, { rungAt: ago(90), leftAt: ago(20) }), NOW), 'left');
  assert.equal(awayState(away(ANNA, { rungAt: ago(5), leftAt: ago(20) }), NOW), 'ringing');
});

test('ring again rings those the call was for, not the ones never called', () => {
  const people = listCallPeople([ANNA, BEN, ME], [ME], [away(BEN, { rungAt: ago(90), leftAt: ago(9) })], NOW);
  assert.deepEqual(people, [
    { userId: ME, state: 'in-call' },
    { userId: BEN, state: 'left' },
    { userId: ANNA, state: 'not-called' },
  ]);
  assert.deepEqual(ringAgainIds(people), [BEN]);
});

test('calling again asks the same people', () => {
  const members = [ME, ANNA, BEN];
  assert.deepEqual(callAgainIds([away(ANNA, { rungAt: ago(90) })], members, ME), [ANNA]);
  assert.equal(callAgainIds([ANNA, BEN].map((id) => away(id, { rungAt: ago(90) })), members, ME), null);
  assert.equal(callAgainIds([], members, ME), null);
});

test('a second ring for the same call is new, until the call has ended', () => {
  const log = new RingLog();
  const first = { callId: 'c', notificationId: 'n1', receivedAt: NOW };
  const second = { callId: 'c', notificationId: 'n2', receivedAt: NOW + 1 };
  log.handled(first);
  assert.equal(log.isNew(first), false);
  assert.equal(log.isNew(second), true);
  log.ended('c');
  assert.equal(log.isNew(second), false);
  assert.equal(answeredRing(away(ME, { rungAt: ago(20), declinedAt: ago(10) })), true);
  assert.equal(answeredRing(away(ME, { rungAt: ago(5), leftAt: ago(10) })), false);
});

test('a ring names who rang, not who started the call', () => {
  const signal = parseCallSignal({
    notificationType: 'CALL_RINGING',
    data: { callId: 'c', groupId: 'g', startedBy: ME, rungBy: ANNA },
  });
  assert.equal(signal?.kind === 'ringing' && signal.call.startedBy, ANNA);
});

test('an event place leads to directions, a web address to itself, a video call nowhere', () => {
  const at = (location: string | null, latitude: number | null = null, longitude: number | null = null) =>
    eventPlaceLink({ location, latitude, longitude });
  const maps = 'https://www.google.com/maps/dir/?api=1&destination=';
  assert.equal(at('Lal Bagh', 12.95, 77.58)?.href, `${maps}12.95%2C77.58`);
  assert.equal(at('MG Road & 5th, Bengaluru')?.href, `${maps}MG%20Road%20%26%205th%2C%20Bengaluru`);
  assert.deepEqual(at('https://maps.app.goo.gl/x'), { href: 'https://maps.app.goo.gl/x', directions: false });
  assert.equal(at("Riya's place")?.directions, true);
  assert.equal(at('Zoom Street 4')?.directions, true);
  for (const text of ['video call', 'A video call', 'Online', 'Zoom', 'on Google Meet', 'javascript:alert(1) https://x', '', null]) {
    assert.equal(at(text), null, String(text));
  }
  assert.equal(eventPlaceName({ location: null, latitude: 1, longitude: 2 }), 'Place on the map');
  assert.equal(eventPlaceName({ location: ' ', latitude: null, longitude: null }), null);
});

test('the call dialog offers everyone and each member', async () => {
  const { StartCallView } = await vite.ssrLoadModule('/src/features/calls/StartCallModal.tsx');
  const html = renderToStaticMarkup(React.createElement(StartCallView, {
    type: 'VIDEO', busy: false, onStart() {}, onClose() {},
    people: [{ userId: ANNA, name: 'Anna' }, { userId: BEN, name: 'Ben' }],
  }));
  assert.match(html, /Call everyone/);
  assert.match(html, /aria-label="Search people to call"/);
  assert.match(html, /Anna/);
  assert.equal(html.match(/type="checkbox"/g)?.length, 2);
  assert.match(html, /disabled=""[^>]*>[^<]*(<[^>]*>)*Call selected/);
});

test('the people panel rings those away, never the user or someone ringing', async () => {
  const { CallPeoplePanel, AloneNotice } = await vite.ssrLoadModule('/src/features/calls/CallPeople.tsx');
  const names = new Map([[ME, 'Me'], [ANNA, 'Anna'], [BEN, 'Ben']]);
  const people = [
    { userId: ME, state: 'in-call' }, { userId: ANNA, state: 'ringing' }, { userId: BEN, state: 'declined' },
  ];
  const html = renderToStaticMarkup(React.createElement(CallPeoplePanel, {
    people, names, selfId: ME, busyIds: new Set(), onRing() {}, onClose() {},
  }));
  assert.match(html, /aria-label="Ring Ben"/);
  assert.doesNotMatch(html, /Ring Anna|Ring Me/);
  const notice = (list: unknown) => renderToStaticMarkup(React.createElement(AloneNotice, {
    people: list, names, busy: false, onRing() {}, onChoose() {},
  }));
  assert.equal(notice(people), '');
  assert.match(notice([people[0], people[2]]), /Ben: declined.*Ring again/s);
});

test('an event place renders as a safe link that opens in a new tab', async () => {
  const { EventPlace } = await vite.ssrLoadModule('/src/features/events/EventPlace.tsx');
  const html = renderToStaticMarkup(React.createElement(EventPlace, {
    event: { location: 'Lal Bagh', latitude: 12.95, longitude: 77.58 }, linked: true,
  }));
  assert.match(html, /target="_blank" rel="noopener noreferrer"/);
  assert.match(html, /Get directions/);
});
