import assert from 'node:assert/strict';
import test from 'node:test';
import { createAdminClient } from '../src/features/admin/adminClient.ts';
import { CHAT_RULES_CONFIG, formatRuleValue, validateRuleForm } from '../src/features/admin/serviceRules.ts';
import { createChatClient, resolveChatApiRoot } from '../src/features/chat/chatClient.ts';
import {
  buildChatSocketUrl,
  canDeleteMessage,
  characterCount,
  chatReconnectDelayMs,
  checkDraft,
  formatUnreadBadge,
  mergeMessages,
  newestMessageId,
  parseChatFrame,
  senderLabel,
} from '../src/features/chat/chatLogic.ts';
import { ChatSocket, type ChatSocketTimers, type ChatWebSocketLike } from '../src/features/chat/chatSocket.ts';
import { ChatApiError, type ChatEventFrame, type ChatMessageDto, type ChatSocketStatus } from '../src/features/chat/types.ts';

const GROUP = '22222222-2222-4222-8222-222222222222';
const OTHER_GROUP = '99999999-9999-4999-8999-999999999999';
const ME = '11111111-1111-4111-8111-111111111111';
const RAVI = '44444444-4444-4444-8444-444444444444';

function message(partial: Partial<ChatMessageDto> & Pick<ChatMessageDto, 'messageId' | 'createdAt'>): ChatMessageDto {
  return { groupId: GROUP, senderId: RAVI, type: 'TEXT', body: 'hi', deleted: false, ...partial };
}

interface RecordedRequest {
  url: string;
  init: RequestInit;
}

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

function recordingFetch(responses: Response[]) {
  const requests: RecordedRequest[] = [];
  const fetchImpl = async (url: string, init: RequestInit = {}) => {
    requests.push({ url, init });
    const next = responses.shift();
    assert.ok(next, `unexpected request ${url}`);
    return next;
  };
  return { requests, fetchImpl };
}

// ---- TC-CHAT-01: members read the history and send; refusals keep the server's message -----

test('TC-CHAT-01: the client reads history pages and sends through /api/v1', async () => {
  const sent = message({ messageId: 'm-2', createdAt: '2026-12-24T10:00:01Z', senderId: ME, body: 'hello' });
  const { requests, fetchImpl } = recordingFetch([
    jsonResponse(200, { items: [], hasMore: false, nextBefore: null }),
    jsonResponse(200, { items: [], hasMore: false, nextBefore: null }),
    jsonResponse(201, sent),
  ]);
  const client = createChatClient(fetchImpl, 'https://localhost:9443/api/v1/');

  await client.listMessages(GROUP);
  await client.listMessages(GROUP, { before: 'm-1', limit: 20 });
  assert.deepEqual(await client.sendMessage(GROUP, 'hello', 'c-1'), sent);

  assert.equal(requests[0]!.url, `https://localhost:9443/api/v1/groups/${GROUP}/messages`);
  assert.equal(requests[1]!.url, `https://localhost:9443/api/v1/groups/${GROUP}/messages?before=m-1&limit=20`);
  assert.equal(requests[2]!.init.method, 'POST');
  assert.deepEqual(JSON.parse(String(requests[2]!.init.body)), { body: 'hello', clientMessageId: 'c-1' });
  assert.equal(resolveChatApiRoot('/api/v1'), '/api/v1');
});

test('TC-CHAT-01: a refusal becomes a ChatApiError with the server message', async () => {
  const { fetchImpl } = recordingFetch([
    jsonResponse(403, { status: 403, error: 'FORBIDDEN', message: 'You are not a member of this group' }),
    new Response('gateway down', { status: 502 }),
  ]);
  const client = createChatClient(fetchImpl, 'https://localhost:9443');

  await assert.rejects(client.sendMessage(GROUP, 'hi'), (err: unknown) => {
    assert.ok(err instanceof ChatApiError);
    assert.equal(err.status, 403);
    assert.equal(err.message, 'You are not a member of this group');
    return true;
  });
  await assert.rejects(client.listMessages(GROUP), /Unable to load messages\./);
});

// ---- TC-CHAT-02: chat rules in the composer and the admin Chat Rules tab ---------------------

test('TC-CHAT-02: a draft is trimmed and counted in characters, as R-CHAT-2 counts', () => {
  assert.deepEqual(checkDraft('   \n ', 10), { ok: false, error: null });
  assert.deepEqual(checkDraft('  hi  ', 10), { ok: true, body: 'hi' });
  assert.equal(characterCount('🌴🌴🌴'), 3);
  assert.deepEqual(checkDraft('🌴🌴🌴', 3), { ok: true, body: '🌴🌴🌴' });
  assert.deepEqual(checkDraft('abcdef', 4), { ok: false, error: '2 characters over the limit of 4.' });
});

test('TC-CHAT-02: the Chat Rules tab checks R-CHAT-1 to R-CHAT-4 the way Chat Service does', () => {
  const fields = CHAT_RULES_CONFIG.fields;
  assert.deepEqual(fields.map((f) => f.code), ['R-CHAT-1', 'R-CHAT-2', 'R-CHAT-3', 'R-CHAT-4']);
  assert.deepEqual(CHAT_RULES_CONFIG.defaults, {
    chatEnabled: true,
    maxMessageLength: 2000,
    maxMessagesPerMinute: 30,
    directMessagesEnabled: true,
  });

  const ok = validateRuleForm(fields, 'REGION', ' IN-KL ', {
    chatEnabled: 'false',
    maxMessageLength: '4000',
    maxMessagesPerMinute: '',
    directMessagesEnabled: 'false',
  });
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.values, {
    chatEnabled: false,
    maxMessageLength: 4000,
    maxMessagesPerMinute: null,
    directMessagesEnabled: false,
  });

  const tooBig = validateRuleForm(fields, 'ORG', 'college-a', {
    chatEnabled: '',
    maxMessageLength: '4001',
    maxMessagesPerMinute: '0',
    directMessagesEnabled: '',
  });
  assert.equal(tooBig.ok, false);
  assert.equal(tooBig.errors.maxMessageLength, 'Must be at most 4000.');
  assert.equal(tooBig.errors.maxMessagesPerMinute, 'Must be at least 1.');

  const global = validateRuleForm(fields, 'GLOBAL', '', {
    chatEnabled: 'true',
    maxMessageLength: '',
    maxMessagesPerMinute: '601',
    directMessagesEnabled: 'true',
  });
  assert.equal(global.errors.maxMessageLength, 'Required for GLOBAL.');
  assert.equal(global.errors.maxMessagesPerMinute, 'Must be at most 600.');

  assert.equal(formatRuleValue(fields[0]!, false), 'Read only');
  assert.equal(formatRuleValue(fields[1]!, 1), '1 character');
  assert.equal(formatRuleValue(fields[2]!, 30), '30 messages');
  assert.equal(formatRuleValue(fields[3]!, false), 'Disabled');
});

test('TC-CHAT-02: the admin client reads and replaces chat rules', async () => {
  const row = {
    id: 'r-1', scope: 'REGION', scopeId: 'IN-KL', chatEnabled: null, maxMessageLength: 500,
    maxMessagesPerMinute: null, directMessagesEnabled: false, updatedBy: ME, updatedAt: '2026-12-24T10:00:00Z',
  };
  const { requests, fetchImpl } = recordingFetch([
    jsonResponse(200, { items: [row], total: 1 }),
    jsonResponse(200, row),
  ]);
  const client = createAdminClient(fetchImpl, 'https://localhost:9443/api/v1');

  assert.equal((await client.listChatRules()).total, 1);
  await client.updateChatRules('REGION', ' IN-KL ', {
    chatEnabled: null,
    maxMessageLength: 500,
    maxMessagesPerMinute: null,
    directMessagesEnabled: false,
  });

  assert.match(requests[0]!.url, /\/api\/v1\/admin\/chat\/rules$/);
  assert.match(requests[1]!.url, /\/api\/v1\/admin\/chat\/rules\/REGION\/IN-KL$/);
  assert.equal(requests[1]!.init.method, 'PUT');
  assert.deepEqual(JSON.parse(String(requests[1]!.init.body)), {
    chatEnabled: null, maxMessageLength: 500, maxMessagesPerMinute: null, directMessagesEnabled: false,
  });
});

// ---- TC-CHAT-03: a message is shown once, however often it arrives ----------------------------

test('TC-CHAT-03: the send response and its live echo show as one message, in time order', () => {
  const older = message({ messageId: 'b', createdAt: '2026-12-24T10:00:00Z' });
  const sameTime = message({ messageId: 'a', createdAt: '2026-12-24T10:00:00Z' });
  const mine = message({ messageId: 'c', createdAt: '2026-12-24T10:00:05Z', senderId: ME });

  const afterSend = mergeMessages([older], [mine]);
  const afterEcho = mergeMessages(afterSend, [{ ...mine }, sameTime]);

  assert.deepEqual(afterEcho.map((m) => m.messageId), ['a', 'b', 'c']);
  assert.equal(newestMessageId(afterEcho), 'c');
  assert.equal(newestMessageId([]), null);
});

// ---- TC-CHAT-04: live delivery on /ws/chat ---------------------------------------------------

class FakeSocket implements ChatWebSocketLike {
  readyState = 0;
  sent: unknown[] = [];
  closed = false;
  onopen: ((event: unknown) => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;
  onclose: ((event: unknown) => void) | null = null;

  readonly url: string;

  constructor(url: string) {
    this.url = url;
  }

  send(data: string) {
    this.sent.push(JSON.parse(data));
  }
  close() {
    this.closed = true;
  }
  open() {
    this.readyState = 1;
    this.onopen?.({});
  }
  receive(frame: unknown) {
    this.onmessage?.({ data: JSON.stringify(frame) });
  }
  drop() {
    this.readyState = 3;
    this.onclose?.({});
  }
}

function fakeTimers() {
  const timeouts: { handler: () => void; ms: number }[] = [];
  const intervals: { handler: () => void; ms: number; cleared: boolean }[] = [];
  const timers: ChatSocketTimers = {
    setTimeout: (handler, ms) => {
      timeouts.push({ handler, ms });
      return timeouts.length - 1;
    },
    clearTimeout: () => undefined,
    setInterval: (handler, ms) => {
      intervals.push({ handler, ms, cleared: false });
      return intervals.length - 1;
    },
    clearInterval: (handle) => {
      intervals[handle as number]!.cleared = true;
    },
  };
  return { timers, timeouts, intervals };
}

const flush = () => new Promise((resolve) => setImmediate(resolve));

test('TC-CHAT-04: the socket subscribes to its group, delivers its events and pings', async () => {
  const sockets: FakeSocket[] = [];
  const events: ChatEventFrame[] = [];
  const statuses: ChatSocketStatus[] = [];
  const { timers, intervals } = fakeTimers();
  const chat = new ChatSocket({
    groupId: GROUP,
    getUrl: async () => buildChatSocketUrl('https://localhost:9443/api/v1', 'tok en'),
    onEvent: (event) => events.push(event),
    onStatus: (status) => statuses.push(status),
    createSocket: (url) => {
      const socket = new FakeSocket(url);
      sockets.push(socket);
      return socket;
    },
    timers,
  });

  chat.start();
  await flush();
  const socket = sockets[0]!;
  assert.equal(socket.url, 'wss://localhost:9443/ws/chat?token=tok%20en');
  socket.open();
  assert.deepEqual(socket.sent[0], { type: 'SUBSCRIBE', groupId: GROUP });
  socket.receive({ type: 'SUBSCRIBED', groupId: GROUP });
  assert.equal(statuses.at(-1), 'live');

  const live = message({ messageId: 'm-1', createdAt: '2026-12-24T10:00:00Z' });
  socket.receive({ type: 'MESSAGE', groupId: GROUP, message: live });
  socket.receive({ type: 'MESSAGE', groupId: OTHER_GROUP, message: { ...live, groupId: OTHER_GROUP } });
  socket.receive('not json');
  assert.deepEqual(events, [{ type: 'MESSAGE', groupId: GROUP, message: live }]);

  assert.equal(intervals[0]!.ms, 25_000);
  intervals[0]!.handler();
  assert.deepEqual(socket.sent.at(-1), { type: 'PING' });

  chat.stop();
  assert.deepEqual(socket.sent.at(-1), { type: 'UNSUBSCRIBE', groupId: GROUP });
  assert.equal(socket.closed, true);
  assert.equal(intervals[0]!.cleared, true);
  assert.equal(statuses.at(-1), 'offline');
});

test('TC-CHAT-04: after a drop it reconnects with backoff and asks for a reload once subscribed again', async () => {
  const sockets: FakeSocket[] = [];
  let reloads = 0;
  const { timers, timeouts } = fakeTimers();
  const chat = new ChatSocket({
    groupId: GROUP,
    getUrl: async () => 'wss://gateway/ws/chat?token=t',
    onEvent: () => undefined,
    onResubscribed: () => {
      reloads += 1;
    },
    createSocket: (url) => {
      const socket = new FakeSocket(url);
      sockets.push(socket);
      return socket;
    },
    timers,
  });

  chat.start();
  await flush();
  sockets[0]!.open();
  sockets[0]!.receive({ type: 'SUBSCRIBED', groupId: GROUP });
  assert.equal(reloads, 0, 'the first subscription is not a reconnect');

  sockets[0]!.drop();
  assert.equal(timeouts[0]!.ms, 1_000);
  timeouts[0]!.handler();
  await flush();
  sockets[1]!.drop();
  assert.equal(timeouts[1]!.ms, 2_000, 'backs off while it keeps failing');
  timeouts[1]!.handler();
  await flush();
  sockets[2]!.open();
  sockets[2]!.receive({ type: 'SUBSCRIBED', groupId: GROUP });
  assert.equal(reloads, 1);
  chat.stop();

  assert.deepEqual([0, 1, 5, 9].map(chatReconnectDelayMs), [1_000, 2_000, 30_000, 30_000]);
});

test('TC-CHAT-04: a refused subscription is reported, and a signed-out user does not connect', async () => {
  const errors: string[] = [];
  const statuses: ChatSocketStatus[] = [];
  const sockets: FakeSocket[] = [];
  const refused = new ChatSocket({
    groupId: GROUP,
    getUrl: async () => 'wss://gateway/ws/chat?token=t',
    onEvent: () => undefined,
    onServerError: (text) => errors.push(text),
    createSocket: (url) => {
      const socket = new FakeSocket(url);
      sockets.push(socket);
      return socket;
    },
    timers: fakeTimers().timers,
  });
  refused.start();
  await flush();
  sockets[0]!.open();
  sockets[0]!.receive({ type: 'ERROR', groupId: GROUP, message: 'You are not a member of this group' });
  assert.deepEqual(errors, ['You are not a member of this group']);
  refused.stop();

  const signedOut = new ChatSocket({
    groupId: GROUP,
    getUrl: async () => null,
    onEvent: () => undefined,
    onStatus: (status) => statuses.push(status),
    createSocket: () => assert.fail('must not connect'),
    timers: fakeTimers().timers,
  });
  signedOut.start();
  await flush();
  assert.equal(statuses.at(-1), 'offline');
});

test('TC-CHAT-04: frames are parsed strictly and the socket URL is always wss', () => {
  const live = message({ messageId: 'm-1', createdAt: '2026-12-24T10:00:00Z' });
  assert.deepEqual(parseChatFrame({ type: 'DELETED', groupId: GROUP, message: live }), {
    type: 'DELETED', groupId: GROUP, message: live,
  });
  assert.equal(parseChatFrame({ type: 'MESSAGE', groupId: GROUP, message: { messageId: 'x' } }), null);
  assert.equal(parseChatFrame({ type: 'NOPE' }), null);
  assert.deepEqual(parseChatFrame('{"type":"ERROR"}'), { type: 'ERROR', groupId: undefined, message: 'Chat error' });

  assert.equal(buildChatSocketUrl('http://localhost:9443', 'a'), 'wss://localhost:9443/ws/chat?token=a');
  assert.equal(buildChatSocketUrl('/api/v1', 'a', '192.168.0.193:5173'), 'wss://192.168.0.193:5173/ws/chat?token=a');
});

// ---- TC-CHAT-06: unread counts --------------------------------------------------------------

test('TC-CHAT-06: the client reads the unread count and marks the newest message read', async () => {
  const { requests, fetchImpl } = recordingFetch([
    jsonResponse(200, { groupId: GROUP, unreadCount: 3, lastReadMessageId: null }),
    jsonResponse(200, { groupId: GROUP, unreadCount: 0, lastReadMessageId: 'm-9' }),
  ]);
  const client = createChatClient(fetchImpl, 'https://localhost:9443');

  assert.equal((await client.getUnread(GROUP)).unreadCount, 3);
  assert.equal((await client.markRead(GROUP, 'm-9')).unreadCount, 0);

  assert.match(requests[0]!.url, /\/messages\/unread$/);
  assert.match(requests[1]!.url, /\/messages\/read$/);
  assert.equal(requests[1]!.init.method, 'PUT');
  assert.deepEqual(JSON.parse(String(requests[1]!.init.body)), { messageId: 'm-9' });
});

test('TC-CHAT-06: the Chat tab badge hides at 0 and caps at 99+', () => {
  assert.equal(formatUnreadBadge(0), undefined);
  assert.equal(formatUnreadBadge(-1), undefined);
  assert.equal(formatUnreadBadge(7), '7');
  assert.equal(formatUnreadBadge(99), '99');
  assert.equal(formatUnreadBadge(100), '99+');
});

// ---- TC-CHAT-07: deleting your own message, and system messages ------------------------------

test('TC-CHAT-07: only your own undeleted text message offers Delete', () => {
  const mine = message({ messageId: 'm-1', createdAt: '2026-12-24T10:00:00Z', senderId: ME });
  assert.equal(canDeleteMessage(mine, ME), true);
  assert.equal(canDeleteMessage(mine, RAVI), false);
  assert.equal(canDeleteMessage(mine, null), false);
  assert.equal(canDeleteMessage({ ...mine, deleted: true, body: null }, ME), false);
  assert.equal(canDeleteMessage({ ...mine, type: 'SYSTEM', senderId: null }, ME), false);
});

test('TC-CHAT-07: a deletion is never undone by an older copy, and senders are named', async () => {
  const original = message({ messageId: 'm-1', createdAt: '2026-12-24T10:00:00Z', senderId: ME, body: 'oops' });
  const deleted = { ...original, body: null, deleted: true };

  assert.deepEqual(mergeMessages([original], [deleted]), [deleted]);
  assert.deepEqual(mergeMessages([deleted], [original]), [deleted], 'a stale history page keeps the deletion');

  const names = new Map([[RAVI, 'Ravi Kumar']]);
  assert.equal(senderLabel(original, names, ME), 'You');
  assert.equal(senderLabel({ ...original, senderId: RAVI }, names, ME), 'Ravi Kumar');
  assert.equal(senderLabel({ ...original, senderId: 'gone' }, names, ME), 'Former member');
  assert.equal(senderLabel({ ...original, type: 'SYSTEM', senderId: null }, names, ME), 'CircleUp');

  const { requests, fetchImpl } = recordingFetch([jsonResponse(200, deleted)]);
  assert.deepEqual(await createChatClient(fetchImpl, 'https://gw').deleteMessage(GROUP, 'm-1'), deleted);
  assert.equal(requests[0]!.init.method, 'DELETE');
  assert.equal(requests[0]!.url, `https://gw/api/v1/groups/${GROUP}/messages/m-1`);
});
