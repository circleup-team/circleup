import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer, type ViteDevServer } from 'vite';
import type { ChatMessageDto, ChatViewProps } from '../src/features/chat/index.ts';

const GROUP = '22222222-2222-4222-8222-222222222222';
const ME = '11111111-1111-4111-8111-111111111111';
const RAVI = '44444444-4444-4444-8444-444444444444';
const NOW = new Date('2026-12-24T18:00:00');

const MESSAGES: ChatMessageDto[] = [
  {
    messageId: 'm-1', groupId: GROUP, senderId: RAVI, type: 'TEXT', body: 'Reached the beach',
    createdAt: '2026-12-24T09:00:00Z', deleted: false,
  },
  {
    messageId: 'm-2', groupId: GROUP, senderId: ME, type: 'TEXT', body: 'On my way',
    createdAt: '2026-12-24T09:02:00Z', deleted: false,
  },
];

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

async function render(overrides: Partial<ChatViewProps> = {}): Promise<string> {
  const { ChatView, DEFAULT_CHAT_RULES } = await vite.ssrLoadModule('/src/features/chat/index.ts');
  const props: ChatViewProps = {
    messages: MESSAGES,
    namesById: new Map([[RAVI, 'Ravi Kumar']]),
    currentUserId: ME,
    rules: DEFAULT_CHAT_RULES,
    status: 'live',
    draft: '',
    now: NOW,
    onDraftChange: noop,
    onSend: noop,
    onDelete: noop,
    ...overrides,
  };
  return renderToStaticMarkup(React.createElement(ChatView, props));
}

test('own messages show one tick until everyone has read them, then two', async () => {
  const sent = await render({ readPositions: new Map([[RAVI, '2026-12-24T09:00:00Z']]) });
  assert.match(sent, /title="Sent"/);
  assert.doesNotMatch(sent, /Read by everyone/);
  const read = await render({ readPositions: new Map([[RAVI, '2026-12-24T09:02:00Z']]) });
  assert.match(read, /title="Read by everyone"/);
  assert.equal(read.match(/cu-chat-tick/g)?.length, 1, 'only on your own message');
});

test('a reply shows whom and what it answers, and the composer shows the message being answered', async () => {
  const reply: ChatMessageDto = {
    ...MESSAGES[1]!, messageId: 'm-3', body: 'Save me a seat',
    replyTo: { messageId: 'm-1', senderId: RAVI, body: 'Reached the beach', deleted: false },
  };
  const html = await render({ messages: [reply], replyingTo: MESSAGES[0], onReply: noop });
  assert.match(html, /class="cu-chat-quote[^>]*><strong>Ravi Kumar<\/strong><span>Reached the beach<\/span>/);
  assert.match(html, /<strong>Reply to Ravi Kumar<\/strong><span>Reached the beach<\/span>/);
  assert.match(html, /aria-label="Cancel reply"/);
});

test('reactions show their count and who chose them, with your own marked', async () => {
  const reactions = [{ emoji: '👍', userIds: [RAVI, ME] }, { emoji: '🎉', userIds: ['someone-who-left'] }];
  const html = await render({ messages: [{ ...MESSAGES[0]!, reactions }], onReact: noop });
  assert.match(html, /cu-chat-reaction-mine" aria-pressed="true" aria-label="👍 Ravi Kumar, You"[^>]*>👍 2</);
  assert.match(html, /aria-pressed="false" aria-label="🎉 Former member"[^>]*>🎉 1</);
});
