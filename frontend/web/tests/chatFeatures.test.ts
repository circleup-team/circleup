import assert from 'node:assert/strict';
import test from 'node:test';
import { createChatClient } from '../src/features/chat/chatClient.ts';
import {
  advanceRead,
  applyReaction,
  isReadByAll,
  ownReaction,
  parseChatFrame,
  quoteFor,
  sidebarTypingLabel,
  typingLabel,
  type ReadPositions,
} from '../src/features/chat/chatLogic.ts';
import { ChatSocket, type ChatWebSocketLike } from '../src/features/chat/chatSocket.ts';
import { membersLabel, presenceLabel } from '../src/features/chat/presence.ts';
import type { ChatMessageDto, ChatReadFrame } from '../src/features/chat/types.ts';

const GROUP = '22222222-2222-4222-8222-222222222222';

function message(partial: Partial<ChatMessageDto> = {}): ChatMessageDto {
  return {
    messageId: 'm1', groupId: GROUP, senderId: 'asha', type: 'TEXT', body: 'hi',
    createdAt: '2026-12-25T10:00:00Z', deleted: false, ...partial,
  };
}

/** A client whose requests are recorded and all answered with {@code body}. */
function clientAnswering(body: unknown) {
  const requests: { url: string; method: string; body: unknown }[] = [];
  const client = createChatClient(async (url, init) => {
    requests.push({ url, method: init?.method ?? 'GET', body: init?.body ? JSON.parse(String(init.body)) : undefined });
    return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }, 'https://gw/api/v1');
  return { client, requests };
}

class FakeWebSocket implements ChatWebSocketLike {
  readyState = 1;
  sent: Record<string, unknown>[] = [];
  onopen: ChatWebSocketLike['onopen'] = null;
  onmessage: ChatWebSocketLike['onmessage'] = null;
  onerror: ChatWebSocketLike['onerror'] = null;
  onclose: ChatWebSocketLike['onclose'] = null;
  send(data: string) {
    this.sent.push(JSON.parse(data) as Record<string, unknown>);
  }
  close() {
    this.readyState = 3;
  }
  receive(frame: unknown) {
    this.onmessage?.({ data: JSON.stringify(frame) });
  }
}

const settle = () => new Promise((resolve) => setImmediate(resolve));

// ---- Read ticks -----

test('two ticks need every other member to have read past the message', () => {
  const some: ReadPositions = new Map([['ravi', '2026-12-25T10:00:00Z'], ['meena', null]]);
  assert.equal(isReadByAll(message(), some), false);
  const all = advanceRead(some, 'meena', '2026-12-25T10:05:00Z');
  assert.equal(isReadByAll(message(), all), true);
  assert.equal(isReadByAll(message({ createdAt: '2026-12-25T10:01:00Z' }), all), false);
  assert.equal(isReadByAll(message(), new Map()), false, 'nobody else in the group');
});

test('a read position never moves back, and people outside the group are ignored', () => {
  const reads: ReadPositions = new Map([['ravi', '2026-12-25T10:00:00Z']]);
  assert.equal(advanceRead(reads, 'ravi', '2026-12-25T09:00:00Z'), reads);
  assert.equal(advanceRead(reads, 'left', '2026-12-25T11:00:00Z'), reads);
});

test('the client loads the read positions and READ frames reach the open chat', async () => {
  const { client, requests } = clientAnswering({ groupId: GROUP, members: [] });
  await client.getReads(GROUP);
  assert.equal(requests[0]!.url, `https://gw/api/v1/groups/${GROUP}/messages/reads`);

  const fake = new FakeWebSocket();
  const reads: ChatReadFrame[] = [];
  const socket = new ChatSocket({
    groupId: GROUP, getUrl: async () => 'wss://gw', createSocket: () => fake, onEvent: () => undefined,
    onRead: (event) => reads.push(event),
  });
  socket.start();
  await settle();
  const frame = { type: 'READ', groupId: GROUP, userId: 'ravi', lastReadAt: '2026-12-25T10:00:00Z' };
  fake.receive(frame);
  fake.receive({ ...frame, groupId: 'other' });
  socket.stop();
  assert.deepEqual(reads, [frame]);
  assert.equal(parseChatFrame({ type: 'READ', groupId: GROUP }), null);
});

// ---- Typing -----

test('typing is sent at most every 3 seconds, only on an open socket, and others are heard', async () => {
  const fake = new FakeWebSocket();
  const heard: string[] = [];
  const socket = new ChatSocket({
    groupId: GROUP, getUrl: async () => 'wss://gw', createSocket: () => fake, onEvent: () => undefined,
    onTyping: (event) => heard.push(event.userId),
  });
  socket.typing(10_000);
  socket.start();
  await settle();
  for (const now of [10_000, 11_000, 12_999, 13_000]) socket.typing(now);
  assert.deepEqual(fake.sent, [{ type: 'TYPING', groupId: GROUP }, { type: 'TYPING', groupId: GROUP }]);
  fake.receive({ type: 'TYPING', groupId: GROUP, userId: 'ravi' });
  fake.receive({ type: 'TYPING', groupId: 'other', userId: 'meena' });
  assert.deepEqual(heard, ['ravi']);
  socket.stop();
});

test('the header says who is typing by first name', () => {
  assert.equal(typingLabel([]), null);
  assert.equal(typingLabel(['Ravi Kumar']), 'Ravi is typing…');
  assert.equal(typingLabel(['Ravi Kumar', 'Meena Joseph']), 'Ravi and Meena are typing…');
  assert.equal(typingLabel(['a', 'b', 'c']), '3 people are typing…');
  assert.equal(typingLabel([{ name: 'Ravi Kumar', activity: 'recording' }]), 'Ravi is recording audio…');
  assert.equal(sidebarTypingLabel('direct', [{ name: 'Ravi Kumar', activity: 'typing' }]), 'typing…');
  assert.equal(sidebarTypingLabel('direct', [{ name: 'Ravi Kumar', activity: 'recording' }]), 'recording audio…');
  assert.equal(sidebarTypingLabel('group', [{ name: 'Ravi Kumar', activity: 'typing' }]), 'Ravi is typing…');
  assert.equal(sidebarTypingLabel('group', [{ name: 'Someone', activity: 'typing' }]), 'typing…');
  assert.equal(sidebarTypingLabel('group', [{ name: 'Ravi Kumar', activity: 'recording' }]), 'Ravi is recording audio…');
});

test('stopTyping and activity transitions send immediately and watched chats receive typing and message events', async () => {
  const fake = new FakeWebSocket();
  const heardTyping: { groupId: string; userId: string; activity?: string; active?: boolean }[] = [];
  const heardEvents: string[] = [];
  const WATCHED = '33333333-3333-4333-8333-333333333333';
  const NEXT = '44444444-4444-4444-8444-444444444444';

  const socket = new ChatSocket({
    groupId: GROUP,
    watchGroupIds: [WATCHED],
    getUrl: async () => 'wss://gw',
    createSocket: () => fake,
    onEvent: (event) => heardEvents.push(event.message.messageId),
    onTyping: (event) => heardTyping.push(event),
  });
  socket.start();
  await settle();
  fake.onopen?.({});

  // stopTyping when nothing was sent does not emit an extra frame.
  socket.stopTyping();
  assert.deepEqual(fake.sent, [
    { type: 'SUBSCRIBE', groupId: GROUP },
    { type: 'WATCH', groupIds: [WATCHED] },
  ]);

  // typing -> recording transition bypasses 3s keepalive wait; stopTyping resets throttle immediately.
  socket.typing(10_000, 'typing');
  socket.typing(10_500, 'recording');
  socket.stopTyping();
  socket.typing(10_600, 'typing');
  assert.deepEqual(fake.sent.slice(2), [
    { type: 'TYPING', groupId: GROUP },
    { type: 'TYPING', groupId: GROUP, activity: 'recording' },
    { type: 'TYPING', groupId: GROUP, active: false },
    { type: 'TYPING', groupId: GROUP },
  ]);

  socket.setWatchGroupIds([NEXT]);
  assert.deepEqual(fake.sent.slice(6), [
    { type: 'WATCH', groupIds: [NEXT] },
    { type: 'UNWATCH', groupIds: [WATCHED] },
  ]);

  fake.receive({ type: 'TYPING', groupId: NEXT, userId: 'ravi', activity: 'recording' });
  fake.receive({ type: 'TYPING', groupId: NEXT, userId: 'ravi', active: false });
  fake.receive({ type: 'TYPING', groupId: WATCHED, userId: 'meena' }); // unwatched, ignored
  fake.receive({ type: 'MESSAGE', groupId: NEXT, message: message({ groupId: NEXT, messageId: 'm-watch' }) });

  assert.deepEqual(heardTyping, [
    { type: 'TYPING', groupId: NEXT, userId: 'ravi', activity: 'recording' },
    { type: 'TYPING', groupId: NEXT, userId: 'ravi', active: false },
  ]);
  assert.deepEqual(heardEvents, ['m-watch']);
  socket.stop();
});

// ---- Online and last seen -----

test('a socket without a group follows no chat, is live after the first PONG and pings on', async () => {
  const fake = new FakeWebSocket();
  const statuses: string[] = [];
  const socket = new ChatSocket({
    getUrl: async () => 'wss://gw', createSocket: () => fake, onStatus: (status) => statuses.push(status),
  });
  socket.start();
  await settle();
  fake.onopen?.({});
  assert.deepEqual(fake.sent, [{ type: 'PING' }]);
  fake.receive({ type: 'PONG' });
  assert.equal(statuses.at(-1), 'live');
  socket.typing(10_000);
  socket.stop();
  assert.equal(fake.sent.length, 1, 'no TYPING and no UNSUBSCRIBE without a group');
});

test('presence reads as online or when someone was last seen', () => {
  const now = new Date(2026, 11, 25, 12, 0);
  const seen = (...at: [number, number, number, number, number]) =>
    presenceLabel({ userId: 'ravi', online: false, lastSeenAt: new Date(...at).toISOString() }, now);
  assert.equal(presenceLabel({ userId: 'ravi', online: true, lastSeenAt: null }, now), 'online');
  assert.equal(presenceLabel(undefined, now), null);
  assert.equal(presenceLabel({ userId: 'ravi', online: false, lastSeenAt: null, hidden: true }, now), 'last seen hidden');
  assert.equal(seen(2026, 11, 25, 12, 0), 'last seen just now');
  assert.equal(seen(2026, 11, 25, 11, 59), 'last seen 1 minute ago');
  assert.equal(seen(2026, 11, 25, 9, 5), 'last seen at 09:05');
  assert.equal(seen(2026, 11, 24, 23, 30), 'last seen yesterday at 23:30');
  assert.equal(seen(2026, 11, 3, 8, 0), 'last seen 3 Dec');
  assert.equal(seen(2025, 11, 3, 8, 0), 'last seen 3 Dec 2025');
});

test('the header counts who is online once it is more than you, from the presence endpoint', async () => {
  const { client, requests } = clientAnswering({ groupId: GROUP, members: [] });
  await client.getPresence(GROUP);
  assert.equal(requests[0]!.url, `https://gw/api/v1/groups/${GROUP}/presence`);
  const member = (userId: string, online: boolean) => [userId, { userId, online, lastSeenAt: null }] as const;
  assert.equal(membersLabel(3, new Map()), '3 members');
  assert.equal(membersLabel(3, new Map([member('me', true), member('ravi', false)])), '3 members');
  assert.equal(membersLabel(3, new Map([member('me', true), member('ravi', true)])), '3 members, 2 online');
});

// ---- Replies -----

test('a reply is sent with the ID of the message it answers', async () => {
  const { client, requests } = clientAnswering(message());
  await client.sendMessage(GROUP, 'yes', 'c-1', 'm1');
  assert.deepEqual(requests[0]!.body, { body: 'yes', clientMessageId: 'c-1', replyToId: 'm1' });
});

test('a quote follows the loaded message, which may have been deleted since', () => {
  const quoted = { messageId: 'm1', senderId: 'asha', body: 'hi', deleted: false };
  const reply = message({ messageId: 'm2', replyTo: quoted });
  assert.equal(quoteFor(reply, []), quoted);
  assert.equal(quoteFor(reply, [message({ deleted: true, body: null })])?.deleted, true);
  assert.equal(quoteFor(message(), []), null);
  assert.equal(quoteFor({ ...reply, deleted: true }, []), null);
});

// ---- Reactions -----

test('a member has one emoji on a message; the live echo of the same one changes nothing', () => {
  let messages = applyReaction([message()], { messageId: 'm1', userId: 'ravi', emoji: '👍' });
  messages = applyReaction(messages, { messageId: 'm1', userId: 'meena', emoji: '👍' });
  const echoed = applyReaction(messages, { messageId: 'm1', userId: 'ravi', emoji: '👍' });
  assert.deepEqual(echoed[0]!.reactions, [{ emoji: '👍', userIds: ['ravi', 'meena'] }]);
  messages = applyReaction(messages, { messageId: 'm1', userId: 'ravi', emoji: '🎉' });
  assert.deepEqual(messages[0]!.reactions, [{ emoji: '👍', userIds: ['meena'] }, { emoji: '🎉', userIds: ['ravi'] }]);
  assert.equal(ownReaction(messages[0]!, 'ravi'), '🎉');
  messages = applyReaction(messages, { messageId: 'm1', userId: 'ravi' });
  assert.deepEqual(messages[0]!.reactions, [{ emoji: '👍', userIds: ['meena'] }]);
  assert.equal(ownReaction(messages[0]!, 'ravi'), null);
});

test('reactions are set with PUT and removed with DELETE, and REACTION frames are parsed', async () => {
  const { client, requests } = clientAnswering({});
  await client.react(GROUP, 'm1', '🔥');
  await client.react(GROUP, 'm1', null);
  const url = `https://gw/api/v1/groups/${GROUP}/messages/m1/reaction`;
  assert.deepEqual(requests, [
    { url, method: 'PUT', body: { emoji: '🔥' } },
    { url, method: 'DELETE', body: undefined },
  ]);
  const frame = { type: 'REACTION', groupId: GROUP, messageId: 'm1', userId: 'ravi' };
  assert.deepEqual(parseChatFrame(frame), { ...frame, emoji: undefined });
  assert.equal(parseChatFrame({ ...frame, messageId: 5 }), null);
});

// ---- Search -----

test('search asks for the text as typed, and for older matches with before', async () => {
  const { client, requests } = clientAnswering({ items: [], hasMore: false, nextBefore: null });
  await client.searchMessages(GROUP, '50% off & more');
  await client.searchMessages(GROUP, 'ferry', 'm9');
  const url = `https://gw/api/v1/groups/${GROUP}/messages/search`;
  assert.equal(requests[0]!.url, `${url}?q=50%25+off+%26+more&limit=30`);
  assert.equal(requests[1]!.url, `${url}?q=ferry&limit=30&before=m9`);
});
