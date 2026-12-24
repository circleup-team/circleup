import assert from 'node:assert/strict';
import test from 'node:test';
import { createChatClient } from '../src/features/chat/chatClient.ts';
import { advanceRead, isReadByAll, parseChatFrame, typingLabel, type ReadPositions } from '../src/features/chat/chatLogic.ts';
import { ChatSocket, type ChatWebSocketLike } from '../src/features/chat/chatSocket.ts';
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
});
