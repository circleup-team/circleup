import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer, type ViteDevServer } from 'vite';
import type { ChatMessageDto, ChatViewProps } from '../src/features/chat/index.ts';
import {
  isPinned,
  keepOwnVotes,
  latestPinnedMessage,
  pinExpiryText,
  typingNames,
} from '../src/features/chat/chatLogic.ts';
import { createChatClient } from '../src/features/chat/chatClient.ts';

const GROUP = '22222222-2222-4222-8222-222222222222';
const ME = '11111111-1111-4111-8111-111111111111';
const RAVI = '44444444-4444-4444-8444-444444444444';
const NOW = Date.parse('2026-12-26T10:00:00Z');
const noop = () => undefined;

const message = (over: Partial<ChatMessageDto> = {}): ChatMessageDto => ({
  messageId: 'm-1', groupId: GROUP, senderId: RAVI, type: 'TEXT', body: 'Bring sunscreen',
  createdAt: '2026-12-26T09:00:00Z', deleted: false, ...over,
});

let vite: ViteDevServer;
test.before(async () => {
  vite = await createServer({
    server: { middlewareMode: true, hmr: false }, appType: 'custom', optimizeDeps: { noDiscovery: true },
  });
});
test.after(async () => {
  await vite.close();
});

test('a pin counts until its time is over; without a time it stays', () => {
  const pinnedAt = '2026-12-25T10:00:00Z';
  assert.equal(isPinned(message(), NOW), false);
  assert.equal(isPinned(message({ pinnedAt }), NOW), true);
  assert.equal(isPinned(message({ pinnedAt, pinnedUntil: '2026-12-26T10:00:01Z' }), NOW), true);
  assert.equal(isPinned(message({ pinnedAt, pinnedUntil: '2026-12-26T10:00:00Z' }), NOW), false);
  assert.equal(isPinned(message({ pinnedAt, deleted: true }), NOW), false);
  const older = message({ messageId: 'old', pinnedAt });
  const over = message({ messageId: 'over', pinnedAt: '2026-12-25T12:00:00Z', pinnedUntil: '2026-12-26T09:00:00Z' });
  assert.equal(latestPinnedMessage([over, older], NOW)?.messageId, 'old', 'the one below shows once the newer pin ends');
});

test('the pinned list says when each pin ends', () => {
  const until = (minutes: number) => new Date(NOW + minutes * 60_000).toISOString();
  assert.equal(pinExpiryText(null, NOW), 'Stays until someone unpins it');
  assert.equal(pinExpiryText(until(0.2), NOW), 'Unpins in 1 minute');
  assert.equal(pinExpiryText(until(45), NOW), 'Unpins in 45 minutes');
  assert.equal(pinExpiryText(until(24 * 60), NOW), 'Unpins in 24 hours');
  assert.equal(pinExpiryText(until(7 * 24 * 60), NOW), 'Unpins in 7 days');
});

test('the chosen time goes to the server', async () => {
  let sent: unknown;
  const client = createChatClient(async (_url: string, init?: RequestInit) => {
    sent = JSON.parse(String(init?.body));
    return new Response(JSON.stringify(message()), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }, 'https://localhost:9443/api/v1');
  await client.pinMessage(GROUP, 'm-1', '24h');
  assert.deepEqual(sent, { duration: '24h' });
});

test('pinning asks for 24 hours, 7 days or always, with 7 days chosen', async () => {
  const { PinDurationModal } = await vite.ssrLoadModule('/src/features/chat/PinModals.tsx');
  const html = renderToStaticMarkup(
    React.createElement(PinDurationModal, { message: message(), onClose: noop, onPin: async () => undefined }),
  );
  assert.deepEqual([...html.matchAll(/value="([^"]+)"/g)].map((m) => m[1]), ['24h', '7d', 'always']);
  assert.match(html.match(/<input[^>]*value="7d"[^>]*>/)![0], /checked/);
  assert.equal(html.match(/checked/g)?.length, 1);
  assert.match(html, /Cancel[\s\S]*Pin</);
});

test('only those who may pin can unpin from the list', async () => {
  const { PinnedListModal } = await vite.ssrLoadModule('/src/features/chat/PinModals.tsx');
  const render = (canPin: boolean) =>
    renderToStaticMarkup(
      React.createElement(PinnedListModal, {
        open: true, messages: [message({ pinnedAt: '2026-12-26T09:30:00Z' })], senderName: () => 'Ravi Kumar', canPin,
        now: NOW, onClose: noop, onOpen: noop, onUnpin: noop,
      }),
    );
  assert.match(render(true), /aria-label="Unpin message"/);
  assert.doesNotMatch(render(false), /aria-label="Unpin message"/);
  assert.match(render(false), /Ravi Kumar[\s\S]*Bring sunscreen[\s\S]*Stays until someone unpins it/);
});

test('a live poll update keeps your own ticks and takes the new counts', () => {
  const poll = (votedByMe: boolean, votes: number) =>
    ({ question: 'Where?', multiple: false, options: [{ id: 'a', text: 'Rock beach', votes, votedByMe }] }) as unknown as ChatMessageDto['poll'];
  const mine = message({ type: 'POLL', poll: poll(true, 1) });
  const live = keepOwnVotes([mine], message({ type: 'POLL', poll: poll(false, 2) }));
  assert.equal(live.poll!.options[0].votedByMe, true);
  assert.equal((live.poll!.options[0] as unknown as { votes: number }).votes, 2);
  const notMine = keepOwnVotes([], message({ type: 'POLL', poll: poll(true, 1) }));
  assert.equal(notMine.poll!.options[0].votedByMe, false, 'the tick of whoever caused the event is not yours');
});

test('someone typing shows as a bubble with their name and dots at the end of the chat', async () => {
  assert.equal(typingNames(['Ravi Kumar']), 'Ravi Kumar');
  assert.equal(typingNames(['Ravi Kumar', 'Meera S']), 'Ravi and Meera');
  assert.equal(typingNames(['A', 'B', 'C']), '3 people');
  const { ChatView, DEFAULT_CHAT_RULES } = await vite.ssrLoadModule('/src/features/chat/index.ts');
  const render = (typing: ChatViewProps['typing']) =>
    renderToStaticMarkup(
      React.createElement(ChatView, {
        messages: [message()], namesById: new Map([[RAVI, 'Ravi Kumar']]), currentUserId: ME, rules: DEFAULT_CHAT_RULES,
        status: 'live', draft: '', now: new Date(NOW), typing, onDraftChange: noop, onSend: noop, onDelete: noop,
      }),
    );
  assert.doesNotMatch(render([]), /cu-chat-typing/);
  const html = render([{ userId: RAVI, name: 'Ravi Kumar' }]);
  assert.ok(html.indexOf('cu-chat-typing-bubble') > html.indexOf('Bring sunscreen'));
  assert.match(html, /cu-chat-typing-name[^>]*>Ravi Kumar</);

  const recordingHtml = render([{ userId: RAVI, name: 'Ravi Kumar', activity: 'recording' }]);
  assert.match(recordingHtml, /cu-chat-typing-recording/);
  assert.match(recordingHtml, /recording audio/);
  assert.doesNotMatch(recordingHtml, /cu-chat-typing-dots/);
});

test('group and direct headers highlight status when someone is typing or recording', async () => {
  const { GroupHeader } = await vite.ssrLoadModule('/src/features/groups/GroupHeader.tsx');
  const { DirectHeader } = await vite.ssrLoadModule('/src/features/chat/DirectHeader.tsx');
  const groupTypingHtml = renderToStaticMarkup(
    React.createElement(GroupHeader, {
      id: GROUP,
      name: 'Hikers',
      status: 'Ravi is typing…',
      typing: true,
      infoOpen: false,
      onBack: noop,
      onToggleInfo: noop,
      onSearch: noop,
      call: null,
    }),
  );
  assert.match(groupTypingHtml, /class="cu-group-status cu-group-status-typing"/);

  const directIdleHtml = renderToStaticMarkup(
    React.createElement(DirectHeader, {
      userId: RAVI,
      name: 'Ravi Kumar',
      status: 'online',
      typing: false,
      callingType: null,
      canCall: true,
      onBack: noop,
      onSearch: noop,
      onOpenProfile: noop,
    }),
  );
  assert.doesNotMatch(directIdleHtml, /cu-group-status-typing/);
});
