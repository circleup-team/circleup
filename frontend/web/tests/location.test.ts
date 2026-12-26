import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';
import { locationApi, MapError, validPoint, type Marker, type Share } from '../src/features/location/api.ts';
import { mapSession } from '../src/features/location/session.ts';
import { feed, tracker, type Update } from '../src/features/location/live.ts';

const group = 'circle-a';
const user = 'member-a';
const rules = { locationEnabled: true, maxLiveShareDurationMinutes: 60, minSecondsBetweenUpdates: 2 };
const end = () => new Date(Date.now() + 60000).toISOString();
const live = (): Share => ({ id: 'live', groupId: group, type: 'LIVE', expiresAt: end() });
const marker = (): Marker => ({ shareId: 'live', userId: user, type: 'LIVE', name: 'Synthetic',
  lat: 1, lng: 2, expiresAt: end(), label: null });
const update: Update = { groupId: group, userId: user, shareId: 'live', type: 'POSITION', lat: 3, lng: 4 };
const settle = () => new Promise<void>(resolve => setImmediate(resolve));

function device() {
  let send: PositionCallback;
  let reject: PositionErrorCallback;
  const stats = { started: 0, cleared: 0 };
  const geo = {
    watchPosition(success: PositionCallback, failure: PositionErrorCallback) {
      send = success; reject = failure;
      return stats.started++;
    },
    clearWatch() { stats.cleared++; },
  } as Geolocation;
  return { geo, stats,
    emit: (latitude: number) => send({ coords: { latitude, longitude: 2 } } as GeolocationPosition),
    deny: () => reject({ code: 1 } as GeolocationPositionError) };
}

async function setup() {
  const data = { rules, live: undefined as Share | undefined, markers: [marker()] };
  const calls: string[] = [];
  const api = {
    async snapshot() { calls.push('read'); return { ...data }; },
    async start() { calls.push('start'); return data.live = live(); },
    async stop() { calls.push('stop'); data.live = undefined; },
    async position() { calls.push('position'); return { accepted: true }; },
    async pin() { return { ...live(), type: 'PIN' as const }; },
    async remove() { calls.push('delete'); },
  };
  const session = mapSession(group, user, api);
  session.open();
  await settle();
  return { ...device(), api, session, calls, data };
}

test('map canvas, empty state, named live position and pin action of the creator and group admins render', async () => {
  const vite = await createServer({ server: { middlewareMode: true }, appType: 'custom', optimizeDeps: { noDiscovery: true } });
  try {
    const { Locations, GroupMap } = await vite.ssrLoadModule('/src/features/location/GroupMap.tsx');
    const { MapCanvas } = await vite.ssrLoadModule('/src/features/location/MapCanvas.tsx');
    assert.equal(typeof GroupMap, 'function');
    const html = (markers: Marker[], canDeletePins = false) => renderToStaticMarkup(React.createElement(Locations, { markers, user, canDeletePins }));
    assert.match(renderToStaticMarkup(React.createElement(MapCanvas, { markers: [] })), /Interactive group map/);
    assert.match(html([]), /No live positions/);
    assert.match(html([marker()]), /Synthetic/);
    const pin = { ...marker(), type: 'PIN' as const, label: '<img>' };
    assert.match(html([pin]), /Delete pin/);
    assert.match(html([pin]), /&lt;img&gt;/);
    assert.doesNotMatch(html([{ ...pin, userId: 'other' }]), /Delete pin/);
    assert.match(html([{ ...pin, userId: 'other' }], true), /Delete pin/);
    assert.doesNotMatch(html([{ ...marker(), userId: 'other' }], true), /Delete pin/);
  } finally { await vite.close(); }
});

test('authorized map snapshot filters unrelated shares, expired live markers and invalid coordinates', async () => {
  const api = locationApi(group, async (path, init) => {
    assert.equal(init?.cache, 'no-store');
    if (path === '/location/rules/effective') return Response.json(rules);
    if (path === '/location/shares/me') return Response.json([{ ...live(), groupId: 'other' }]);
    assert.equal(path, '/groups/circle-a/location');
    return Response.json([marker(), { ...marker(), expiresAt: new Date(0) }, { ...marker(), lng: 181 }]);
  });
  const result = await api.snapshot(new AbortController().signal);
  assert.equal(result.markers.length, 1);
  assert.equal(result.live, undefined);
  assert.equal(result.rules.minSecondsBetweenUpdates, 2);
});

test('duration limits use effective rules and accepted minutes reach the correct endpoint', async () => {
  const api = locationApi(group, async (path, init) => {
    assert.equal(path, '/groups/circle-a/location/shares');
    assert.equal(init?.method, 'POST');
    assert.deepEqual(JSON.parse(String(init.body)), { durationMinutes: 15 });
    return Response.json(live());
  });
  for (const n of [0, -1, 1.5, 61, NaN]) assert.throws(() => api.start(n, 60), MapError);
  assert.equal((await api.start(15, 60)).type, 'LIVE');
});

test('pin, delete, position and stop use the DTOs and methods supported by Location', async () => {
  const seen: unknown[] = [];
  const api = locationApi(group, async (path, init) => {
    seen.push([path, init?.method, init?.body && JSON.parse(String(init.body))]);
    return init?.method === 'DELETE' ? new Response(null, { status: 204 }) : Response.json({ accepted: true });
  });
  await api.pin(update, '  Meet  ');
  await api.remove('pin');
  await api.position('live', update, new AbortController().signal);
  await api.stop('live');
  assert.deepEqual(seen, [
    ['/groups/circle-a/location/pins', 'POST', { lat: 3, lng: 4, label: 'Meet' }],
    ['/location/pins/pin', 'DELETE', undefined],
    ['/location/shares/live/position', 'PUT', { lat: 3, lng: 4 }],
    ['/location/shares/live', 'DELETE', undefined],
  ]);
  assert.throws(() => api.pin({ lat: 91, lng: 1 }, ''));
  assert.throws(() => api.pin(update, 'a'.repeat(256)));
  assert.equal(validPoint({ lat: 89, lng: 0 }, true), false);
});

test('permission denial clears the watcher, stops the session and explains recovery', async () => {
  const { session, geo, calls, stats, deny } = await setup();
  assert.deepEqual(calls, ['read']);
  assert.equal(stats.started, 0);
  await session.start(15, geo, true);
  await session.start(15, geo, true);
  assert.equal(stats.started, 1);
  deny();
  await settle();
  assert.equal(stats.cleared, 1);
  assert.ok(calls.includes('stop'));
  assert.match(session.snapshot().notice, /permission denied/);
  session.close();
});

test('insecure or unavailable geolocation never starts sharing', async () => {
  const { session, geo, calls } = await setup();
  await session.start(15, geo, false);
  assert.match(session.snapshot().error, /HTTPS/);
  await session.start(15, undefined, true);
  assert.match(session.snapshot().error, /unavailable/);
  assert.deepEqual(calls, ['read']);
});

test('only one watcher sends the latest point at the rule interval and stops on expiry', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setInterval', 'setTimeout'], now: 10000 });
  const { geo, stats, emit } = device();
  const watch = tracker();
  const values: number[] = [];
  const start = () => watch.start(geo, 14000, 2, async p => { values.push(p.lat); }, () => {});
  assert.equal(start(), true);
  assert.equal(start(), false);
  emit(1);
  await settle();
  emit(2); emit(3);
  t.mock.timers.tick(1999);
  assert.deepEqual(values, [1]);
  t.mock.timers.tick(1);
  await settle();
  assert.deepEqual(values, [1, 3]);
  t.mock.timers.tick(2000);
  emit(4);
  assert.equal(stats.cleared, 1);
  assert.deepEqual(values, [1, 3]);
});

test('stop immediately prevents subsequent coordinate uploads', async () => {
  const { session, geo, stats, emit, calls } = await setup();
  await session.start(15, geo, true);
  const pending = session.stop();
  assert.equal(stats.cleared, 1);
  emit(3);
  await pending;
  assert.ok(!calls.includes('position'));
  assert.equal(session.snapshot().tracking, false);
});

test('only matching group, share and owner move a marker, ending removes it', async () => {
  const { session } = await setup();
  session.onEvent({ ...update, groupId: 'elsewhere' });
  session.onEvent({ ...update, userId: 'other' });
  assert.equal(session.snapshot().markers[0].lat, 1);
  session.onEvent(update);
  assert.equal(session.snapshot().markers[0].lat, 3);
  session.onEvent({ ...update, type: 'SHARE_ENDED' });
  assert.equal(session.snapshot().markers.length, 0);
});

test('closing on logout or group switch discards late snapshots and watches', async () => {
  const { session, api, geo, stats, data } = await setup();
  await session.start(15, geo, true);
  await settle();
  const read = Promise.withResolvers<typeof data>();
  api.snapshot = () => read.promise;
  session.refresh();
  session.close();
  read.resolve(data);
  await settle();
  assert.equal(stats.cleared, 1);
  assert.deepEqual(session.snapshot().markers, []);
  assert.equal(session.snapshot().live, undefined);
  assert.equal(session.snapshot().rules, undefined);
});

test('revocation removes sensitive data and halts tracking', async () => {
  const { session, geo, api, stats } = await setup();
  await session.start(15, geo, true);
  await settle();
  api.snapshot = async () => { throw new MapError(403); };
  session.refresh();
  await settle();
  assert.equal(stats.cleared, 1);
  assert.match(session.snapshot().error, /access/);
  assert.equal(session.snapshot().markers.length, 0);
});

test('gateway outage is identified without echoing upstream details', async () => {
  const session = mapSession(group, user, locationApi(group, async () => { throw new Error('private'); }));
  session.open();
  await settle();
  assert.match(session.snapshot().error, /gateway/);
  assert.doesNotMatch(session.snapshot().error, /private/);
});

test('a pin of someone else can be deleted, a live share cannot, and the backend can still deny it', async () => {
  const { session, data, calls, api } = await setup();
  await session.remove('live');
  assert.ok(!calls.includes('delete'));
  data.markers = [{ ...marker(), type: 'PIN', userId: 'other' }];
  session.refresh();
  await settle();
  await session.remove('live');
  assert.ok(calls.includes('delete'));
  data.markers = [{ ...marker(), type: 'PIN' }];
  session.refresh();
  await settle();
  api.remove = async () => { throw new MapError(403); };
  await session.remove('live');
  assert.match(session.snapshot().error, /access/);
});

test('one WSS subscription uses bearer protocols, reconnects with resync and closes without retry', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { session, calls, data } = await setup();
  const sockets: Socket[] = [];
  class Socket {
    onopen = () => {};
    onclose = () => {};
    onmessage = (_message: { data: string }) => {};
    closed = false;
    constructor(url: URL, protocols: string[]) {
      assert.equal(url.href, 'wss://localhost:9443/ws/location?groupId=circle-a');
      assert.deepEqual(protocols, ['bearer', 'synthetic']);
      sockets.push(this);
    }
    close() { this.closed = true; this.onclose(); }
  }
  const original = globalThis.WebSocket;
  globalThis.WebSocket = Socket as unknown as typeof WebSocket;
  try {
    const dispose = feed('https://localhost:9443/api/v1', group, 'synthetic', session.online, session.onEvent, session.offline);
    sockets[0].onopen();
    await settle();
    sockets[0].onmessage({ data: JSON.stringify(update) });
    assert.equal(session.snapshot().markers[0].lng, 4);
    sockets[0].close();
    await settle();
    t.mock.timers.tick(999);
    assert.equal(sockets.length, 1);
    t.mock.timers.tick(1);
    data.markers = [];
    sockets[1].onopen();
    await settle();
    assert.equal(session.snapshot().markers.length, 0);
    assert.ok(calls.length >= 3);
    dispose();
    assert.ok(sockets[1].closed);
    t.mock.timers.tick(60000);
    assert.equal(sockets.length, 2);
  } finally { globalThis.WebSocket = original; }
});

test('expiry removes stale positions without a server event', async () => {
  const { data, session } = await setup();
  data.markers[0].expiresAt = new Date(0).toISOString();
  session.tick();
  assert.equal(session.snapshot().markers.length, 0);
});

test('a late start after switching groups is revoked without asking for a position', async () => {
  const { session, api, calls, geo, stats } = await setup();
  const start = Promise.withResolvers<Share>();
  api.start = () => start.promise;
  const pending = session.start(15, geo, true);
  session.close();
  start.resolve(live());
  await pending;
  assert.equal(stats.started, 0);
  assert.ok(calls.includes('stop'));
});

test('existing share does not resume automatically and stops after a remote end', async () => {
  const { session, geo, data, stats, calls } = await setup();
  data.live = live();
  session.refresh();
  await settle();
  assert.equal(stats.started, 0);
  await session.start(0, geo, true);
  assert.equal(stats.started, 1);
  assert.ok(!calls.includes('start'));
  session.onEvent({ ...update, type: 'SHARE_ENDED' });
  assert.equal(stats.cleared, 1);
  session.close();
});

test('a rejected stop never reports success or keeps collecting coordinates', async () => {
  const { session, api, geo, stats } = await setup();
  await session.start(15, geo, true);
  api.stop = async () => { throw new MapError(0); };
  await session.stop();
  assert.equal(stats.cleared, 1);
  assert.match(session.snapshot().notice, /unconfirmed/);
  assert.doesNotMatch(session.snapshot().notice, /Sharing stopped/);
  session.close();
});

test('socket attempts end after five retries and device updates stay independent', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const original = globalThis.WebSocket;
  let tries = 0;
  globalThis.WebSocket = class {
    constructor() { tries++; throw new Error('offline'); }
  } as unknown as typeof WebSocket;
  try {
    const close = feed('https://localhost:9443/api/v1', group, 'synthetic', () => {}, () => {}, () => {});
    for (let i = 0; i < 8; i++) t.mock.timers.tick(32000);
    assert.equal(tries, 6);
    close();
  } finally { globalThis.WebSocket = original; }
});
