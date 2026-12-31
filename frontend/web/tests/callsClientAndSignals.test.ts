import assert from 'node:assert/strict';
import test from 'node:test';
import { buildDisplayNames, displayNameFor, initialsFor } from '../src/features/calls/callNames.ts';
import { classifyDisconnect, diffMediaState, isReconnecting } from '../src/features/calls/callRoomLogic.ts';
import { createCallsClient, resolveCallsApiRoot } from '../src/features/calls/callsClient.ts';
import {
  buildNotificationsSocketUrl,
  CallSignalSocket,
  describeEndReason,
  formatCallDuration,
  isRingFresh,
  parseCallSignal,
  reconnectDelayMs,
  RING_TIMEOUT_MS,
  type WebSocketLike,
} from '../src/features/calls/callSignals.ts';
import { CallsApiError, type CallDto } from '../src/features/calls/types.ts';
import { ConnectionState, DisconnectReason } from 'livekit-client';

const GROUP_ID = '22222222-2222-4222-8222-222222222222';
const CALL_ID = '33333333-3333-4333-8333-333333333333';
const CALLER_ID = '44444444-4444-4444-8444-444444444444';

const CALL: CallDto = {
  callId: CALL_ID,
  groupId: GROUP_ID,
  type: 'VIDEO',
  status: 'RINGING',
  startedBy: CALLER_ID,
  eventId: null,
  startedAt: '2026-12-22T10:00:00Z',
  endedAt: null,
  endReason: null,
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

test('resolveCallsApiRoot always targets /api/v1 on the gateway', () => {
  assert.equal(resolveCallsApiRoot('https://localhost:9443/api/v1'), 'https://localhost:9443/api/v1');
  assert.equal(resolveCallsApiRoot('https://localhost:9443/api/v1/'), 'https://localhost:9443/api/v1');
  assert.equal(resolveCallsApiRoot('https://gw.example.com'), 'https://gw.example.com/api/v1');
});

test('calls client hits the Call Service routes with the right methods and bodies', async () => {
  const active = { ...CALL, participantIds: [CALLER_ID] };
  const join = {
    call: CALL,
    url: 'wss://livekit.example.com',
    roomName: `call-${CALL_ID}`,
    token: 'lk-token',
    tokenExpiresAt: '2026-12-22T10:10:00Z',
    participant: { userId: CALLER_ID, joinedAt: '2026-12-22T10:00:01Z', muted: false, videoOn: true },
  };
  const { requests, fetchImpl } = recordingFetch([
    jsonResponse(201, CALL),
    jsonResponse(204),
    jsonResponse(200, active),
    jsonResponse(200, join),
    jsonResponse(200, join),
    jsonResponse(200, { ...CALL, status: 'ACTIVE' }),
    jsonResponse(200, { ...CALL, status: 'ENDED', endReason: 'ENDED_BY_USER' }),
    jsonResponse(200, CALL),
    jsonResponse(200, { userId: CALLER_ID, joinedAt: '2026-12-22T10:00:01Z', muted: true, videoOn: true }),
    jsonResponse(200, { call: CALL, participants: [] }),
  ]);
  const client = createCallsClient(fetchImpl, 'https://localhost:9443/api/v1');
  const root = 'https://localhost:9443/api/v1';

  assert.deepEqual(await client.startCall(GROUP_ID, 'VIDEO'), CALL);
  assert.equal(await client.getActiveCall(GROUP_ID), null);
  assert.deepEqual(await client.getActiveCall(GROUP_ID), active);
  assert.equal((await client.joinCall(CALL_ID)).token, 'lk-token');
  await client.joinCall(CALL_ID, { muted: true, videoOn: false });
  await client.leaveCall(CALL_ID, { keepalive: true });
  await client.endCall(CALL_ID);
  await client.declineCall(CALL_ID);
  await client.updateMedia(CALL_ID, { muted: true });
  await client.getCall(CALL_ID);

  const summary = requests.map((r) => `${r.init.method ?? 'GET'} ${r.url.replace(root, '')}`);
  assert.deepEqual(summary, [
    `POST /groups/${GROUP_ID}/calls`,
    `GET /groups/${GROUP_ID}/calls/active`,
    `GET /groups/${GROUP_ID}/calls/active`,
    `POST /calls/${CALL_ID}/join`,
    `POST /calls/${CALL_ID}/join`,
    `POST /calls/${CALL_ID}/leave`,
    `POST /calls/${CALL_ID}/end`,
    `POST /calls/${CALL_ID}/decline`,
    `PATCH /calls/${CALL_ID}/media`,
    `GET /calls/${CALL_ID}`,
  ]);
  assert.equal(requests[0]!.init.body, JSON.stringify({ type: 'VIDEO' }));
  assert.equal(requests[3]!.init.body, '{}', 'join without choices lets Call Service pick');
  assert.equal(requests[4]!.init.body, JSON.stringify({ muted: true, videoOn: false }));
  assert.equal(requests[5]!.init.keepalive, true);
  assert.equal(requests[8]!.init.body, JSON.stringify({ muted: true }));
});

test('calls client handles direct call endpoints and parseCallSignal supports DIRECT scope', async () => {
  const directCall: CallDto = {
    callId: CALL_ID,
    groupId: null,
    callScope: 'DIRECT',
    targetUserId: '55555555-5555-4555-8555-555555555555',
    conversationId: null,
    type: 'AUDIO',
    status: 'RINGING',
    startedBy: CALLER_ID,
    eventId: null,
    startedAt: '2026-12-25T10:00:00Z',
    endedAt: null,
    endReason: null,
  };
  const { requests, fetchImpl } = recordingFetch([
    jsonResponse(201, directCall),
    jsonResponse(204),
    jsonResponse(200, { ...directCall, participantIds: [CALLER_ID] }),
  ]);
  const client = createCallsClient(fetchImpl, 'https://localhost:9443/api/v1');

  assert.deepEqual(
    await client.startDirectCall('55555555-5555-4555-8555-555555555555', 'AUDIO'),
    directCall,
  );
  assert.equal(await client.getActiveDirectCall('55555555-5555-4555-8555-555555555555'), null);
  assert.equal(
    (await client.getActiveDirectCall('55555555-5555-4555-8555-555555555555'))?.participantIds.length,
    1,
  );
  assert.equal(
    requests[0]!.url,
    'https://localhost:9443/api/v1/calls/direct',
  );
  assert.equal(
    requests[1]!.url,
    'https://localhost:9443/api/v1/calls/direct/55555555-5555-4555-8555-555555555555/active',
  );

  const directRing = parseCallSignal(
    {
      id: 'n-direct',
      notificationType: 'CALL_RINGING',
      data: {
        callId: CALL_ID,
        callScope: 'DIRECT',
        targetUserId: '55555555-5555-4555-8555-555555555555',
        callType: 'AUDIO',
        startedBy: CALLER_ID,
      },
      createdAt: '2026-12-25T10:00:00Z',
    },
    Date.parse('2026-12-25T10:00:05Z'),
  );
  assert.equal(directRing?.kind, 'ringing');
  if (directRing?.kind === 'ringing') {
    assert.equal(directRing.call.groupId, null);
    assert.equal(directRing.call.callScope, 'DIRECT');
    assert.equal(directRing.call.message, 'Tap to answer');
  }

  const directEnd = parseCallSignal({
    notificationType: 'CALL_ENDED',
    data: { callId: CALL_ID, callScope: 'DIRECT', endReason: 'NO_ANSWER' },
  });
  assert.equal(directEnd?.kind, 'ended');
  if (directEnd?.kind === 'ended') {
    assert.equal(directEnd.groupId, null);
    assert.equal(directEnd.callScope, 'DIRECT');
  }
});

test('calls client turns error payloads into CallsApiError', async () => {
  const { fetchImpl } = recordingFetch([
    jsonResponse(409, { status: 409, error: 'CONFLICT', message: 'The group already has a call in progress' }),
    new Response('gateway down', { status: 502, statusText: 'Bad Gateway' }),
  ]);
  const client = createCallsClient(fetchImpl, 'https://localhost:9443/api/v1');

  await assert.rejects(client.startCall(GROUP_ID, 'AUDIO'), (err: unknown) => {
    assert.ok(err instanceof CallsApiError);
    assert.equal(err.status, 409);
    assert.equal(err.error, 'CONFLICT');
    assert.match(err.message, /already has a call/);
    return true;
  });
  await assert.rejects(client.joinCall(CALL_ID), (err: unknown) => {
    assert.ok(err instanceof CallsApiError);
    assert.equal(err.status, 502);
    assert.equal(err.message, 'Unable to join the call.');
    return true;
  });
});

test('parseCallSignal reads CALL_RINGING, CALL_ENDED and CALL_DECLINED notifications', () => {
  const now = Date.parse('2026-12-22T10:00:30Z');
  const ringing = parseCallSignal(
    JSON.stringify({
      id: 'n-1',
      groupId: GROUP_ID,
      notificationType: 'CALL_RINGING',
      title: 'Incoming video call',
      message: 'Tap to join the group call',
      data: { callId: CALL_ID, groupId: GROUP_ID, callType: 'VIDEO', startedBy: CALLER_ID },
      createdAt: '2026-12-22T10:00:00Z',
    }),
    now,
  );
  assert.deepEqual(ringing, {
    kind: 'ringing',
    call: {
      callId: CALL_ID,
      groupId: GROUP_ID,
      callType: 'VIDEO',
      startedBy: CALLER_ID,
      eventId: null,
      notificationId: 'n-1',
      title: 'Incoming video call',
      message: 'Tap to join the group call',
      receivedAt: Date.parse('2026-12-22T10:00:00Z'),
    },
  });

  const ended = parseCallSignal({
    notificationType: 'CALL_ENDED',
    message: 'Nobody answered the group call',
    data: { callId: CALL_ID, groupId: GROUP_ID, endReason: 'NO_ANSWER' },
  });
  assert.deepEqual(ended, {
    kind: 'ended',
    callId: CALL_ID,
    groupId: GROUP_ID,
    endReason: 'NO_ANSWER',
    message: 'Nobody answered the group call',
  });

  const declined = parseCallSignal({
    notificationType: 'CALL_DECLINED',
    groupId: GROUP_ID,
    data: { callId: CALL_ID, userId: CALLER_ID },
  });
  assert.equal(declined?.kind, 'declined');
  assert.equal(declined?.kind === 'declined' ? declined.groupId : null, GROUP_ID, 'falls back to the notification groupId');

  const unknownReason = parseCallSignal({
    notificationType: 'CALL_ENDED',
    data: { callId: CALL_ID, groupId: GROUP_ID, endReason: 'SOMETHING_NEW' },
  });
  assert.equal(unknownReason?.kind === 'ended' ? unknownReason.endReason : 'x', null);
});

test('parseCallSignal ignores non-call and malformed notifications', () => {
  assert.equal(parseCallSignal('not json'), null);
  assert.equal(parseCallSignal(null), null);
  assert.equal(parseCallSignal({ notificationType: 'GROUP_INVITE', data: { callId: CALL_ID, groupId: GROUP_ID } }), null);
  assert.equal(parseCallSignal({ notificationType: 'CALL_RINGING', data: { groupId: GROUP_ID, startedBy: CALLER_ID } }), null);
  assert.equal(parseCallSignal({ notificationType: 'CALL_RINGING', data: { callId: CALL_ID, groupId: GROUP_ID } }), null);
  const audio = parseCallSignal({
    notificationType: 'CALL_RINGING',
    data: { callId: CALL_ID, groupId: GROUP_ID, startedBy: CALLER_ID, callType: 'weird' },
  });
  assert.equal(audio?.kind === 'ringing' ? audio.call.callType : null, 'AUDIO');
  assert.equal(audio?.kind === 'ringing' ? audio.call.title : null, 'Incoming audio call');
});

test('ring freshness, reconnect backoff, durations and end reasons', () => {
  const now = 1_000_000;
  assert.equal(isRingFresh({ receivedAt: now - 1000 }, now), true);
  assert.equal(isRingFresh({ receivedAt: now - RING_TIMEOUT_MS }, now), false);

  assert.deepEqual([0, 1, 2, 3, 4, 5, 6, 20].map(reconnectDelayMs), [1000, 2000, 4000, 8000, 16000, 30000, 30000, 30000]);

  assert.equal(formatCallDuration(0), '0:00');
  assert.equal(formatCallDuration(65_000), '1:05');
  assert.equal(formatCallDuration(3_725_000), '1:02:05');
  assert.equal(formatCallDuration(-5), '0:00');

  assert.match(describeEndReason('NO_ANSWER'), /Nobody answered/);
  assert.match(describeEndReason('MAX_DURATION'), /time limit/);
  assert.match(describeEndReason(null), /has ended/);
});

test('notification socket URL uses wss and carries the token as a query parameter', () => {
  assert.equal(
    buildNotificationsSocketUrl('https://localhost:9443/api/v1', 'a.b+c/d'),
    'wss://localhost:9443/ws/notifications?token=a.b%2Bc%2Fd',
  );
  assert.equal(
    buildNotificationsSocketUrl('https://localhost:9443/api/v1', 'tok', 'https://ws.example.com/ws/notifications?v=1'),
    'wss://ws.example.com/ws/notifications?v=1&token=tok',
  );
  // The token is in the URL, so the socket is never opened unencrypted.
  assert.equal(
    buildNotificationsSocketUrl('http://localhost:9080/api/v1', 'tok'),
    'wss://localhost:9080/ws/notifications?token=tok',
  );
  assert.equal(
    buildNotificationsSocketUrl('https://localhost:9443/api/v1', 'tok', 'WS://gw.local/ws/notifications'),
    'wss://gw.local/ws/notifications?token=tok',
  );
});

class FakeSocket implements WebSocketLike {
  onopen: ((event: unknown) => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onclose: ((event: unknown) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;
  closed = false;
  readonly url: string;
  constructor(url: string) {
    this.url = url;
  }
  close(): void {
    this.closed = true;
  }
}

test('CallSignalSocket delivers signals, reconnects with backoff and stops cleanly', async () => {
  const sockets: FakeSocket[] = [];
  const timers: { fn: () => void; ms: number; cleared: boolean }[] = [];
  const signals: string[] = [];
  let opens = 0;
  let tokenCounter = 0;

  const socket = new CallSignalSocket({
    resolveUrl: async () => `wss://gw/ws/notifications?token=t${++tokenCounter}`,
    onSignal: (signal) => signals.push(signal.kind),
    onOpen: () => {
      opens += 1;
    },
    createSocket: (url) => {
      const s = new FakeSocket(url);
      sockets.push(s);
      return s;
    },
    setTimer: (fn, ms) => {
      const t = { fn, ms, cleared: false };
      timers.push(t);
      return t;
    },
    clearTimer: (handle) => {
      (handle as { cleared: boolean }).cleared = true;
    },
  });

  socket.start();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(sockets.length, 1);
  assert.equal(sockets[0]!.url, 'wss://gw/ws/notifications?token=t1');

  sockets[0]!.onopen?.({});
  assert.equal(opens, 1);
  sockets[0]!.onmessage?.({
    data: JSON.stringify({ notificationType: 'CALL_ENDED', data: { callId: CALL_ID, groupId: GROUP_ID } }),
  });
  sockets[0]!.onmessage?.({ data: JSON.stringify({ notificationType: 'GROUP_INVITE', data: {} }) });
  assert.deepEqual(signals, ['ended']);

  sockets[0]!.onclose?.({});
  assert.equal(timers.length, 1);
  assert.equal(timers[0]!.ms, 1000);
  timers[0]!.fn();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(sockets.length, 2);
  assert.equal(sockets[1]!.url, 'wss://gw/ws/notifications?token=t2', 'each attempt asks for a fresh token');

  sockets[1]!.onclose?.({});
  assert.equal(timers[1]!.ms, 2000, 'backoff grows while connections keep failing');

  socket.stop();
  assert.equal(timers[1]!.cleared, true);
  timers[1]!.fn();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(sockets.length, 2, 'no reconnect after stop');
});

test('CallSignalSocket does not connect without a URL and closes the open socket on stop', async () => {
  const created: FakeSocket[] = [];
  const idle = new CallSignalSocket({
    resolveUrl: async () => null,
    onSignal: () => undefined,
    createSocket: (url) => {
      const s = new FakeSocket(url);
      created.push(s);
      return s;
    },
  });
  idle.start();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(created.length, 0);
  idle.stop();

  const live = new CallSignalSocket({
    resolveUrl: async () => 'wss://gw/ws/notifications?token=x',
    onSignal: () => undefined,
    createSocket: (url) => {
      const s = new FakeSocket(url);
      created.push(s);
      return s;
    },
    setTimer: () => {
      throw new Error('should not reconnect');
    },
  });
  live.start();
  await new Promise((resolve) => setImmediate(resolve));
  live.stop();
  assert.equal(created[0]!.closed, true);
  assert.equal(created[0]!.onclose, null);
});

test('media diff sends only what changed; disconnect reasons map to call screen actions', () => {
  assert.equal(diffMediaState({ muted: false, videoOn: true }, { muted: false, videoOn: true }), null);
  assert.deepEqual(diffMediaState({ muted: false, videoOn: true }, { muted: true, videoOn: true }), { muted: true });
  assert.deepEqual(diffMediaState({ muted: true, videoOn: true }, { muted: false, videoOn: false }), {
    muted: false,
    videoOn: false,
  });

  assert.equal(classifyDisconnect(DisconnectReason.CLIENT_INITIATED), 'client');
  assert.equal(classifyDisconnect(DisconnectReason.ROOM_DELETED), 'room-closed');
  assert.equal(classifyDisconnect(DisconnectReason.PARTICIPANT_REMOVED), 'removed');
  assert.equal(classifyDisconnect(DisconnectReason.DUPLICATE_IDENTITY), 'removed');
  assert.equal(classifyDisconnect(DisconnectReason.SIGNAL_CLOSE), 'lost');
  assert.equal(classifyDisconnect(undefined), 'lost');
});

test('participant names come from the member list, with a short-ID fallback', () => {
  const names = buildDisplayNames(
    [
      { groupId: GROUP_ID, userId: CALLER_ID, role: 'OWNER', displayName: 'Arjun Mehta' },
      { groupId: GROUP_ID, userId: 'u-2', role: 'MEMBER', displayName: 'Riya Patel (You)' },
      { groupId: GROUP_ID, userId: 'u-3', role: 'MEMBER', displayName: null },
    ],
    { id: 'u-2', name: 'Riya Patel' },
  );
  assert.equal(displayNameFor(CALLER_ID, names), 'Arjun Mehta');
  assert.equal(displayNameFor('u-2', names, 'u-2'), 'Riya Patel (You)');
  assert.equal(displayNameFor('abcdef0123456789', names), 'Member abcdef01');
  assert.equal(initialsFor('Arjun Mehta'), 'AM');
  assert.equal(initialsFor('Riya Patel (You)'), 'RP');
  assert.equal(initialsFor('Solo'), 'S');
  assert.equal(initialsFor('   '), '?');
});

test('both stages of a reconnect count as reconnecting', () => {
  assert.equal(isReconnecting(ConnectionState.SignalReconnecting), true);
  assert.equal(isReconnecting(ConnectionState.Reconnecting), true);
  assert.equal(isReconnecting(ConnectionState.Connecting), false);
  assert.equal(isReconnecting(ConnectionState.Connected), false);
});
