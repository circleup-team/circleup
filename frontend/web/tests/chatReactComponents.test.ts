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
    messageId: 'm-2', groupId: GROUP, senderId: null, type: 'SYSTEM', body: 'Video call started',
    createdAt: '2026-12-24T09:01:00Z', deleted: false,
  },
  {
    messageId: 'm-3', groupId: GROUP, senderId: ME, type: 'TEXT', body: 'On my way <b>now</b>',
    createdAt: '2026-12-24T09:02:00Z', deleted: false,
  },
  {
    messageId: 'm-4', groupId: GROUP, senderId: ME, type: 'TEXT', body: null,
    createdAt: '2026-12-24T09:03:00Z', deleted: true,
  },
  {
    messageId: 'm-5', groupId: GROUP, senderId: 'someone-who-left', type: 'TEXT', body: 'bye',
    createdAt: '2026-12-24T09:04:00Z', deleted: false,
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

test('TC-CHAT-04: the chat shows who wrote what, live status and system lines', async () => {
  const html = await render();
  assert.match(html, /role="log"/);
  assert.match(html, /cu-chat-status-live/);
  assert.match(html, />Live</);
  assert.match(html, /Ravi Kumar/);
  assert.match(html, /Reached the beach/);
  assert.match(html, /class="cu-chat-system"><span>Video call started<\/span>/);
  assert.match(html, /cu-chat-msg cu-chat-msg-own/);
  assert.match(html, />You</);
  assert.match(html, /Former member/);
  assert.match(html, /On my way &lt;b&gt;now&lt;\/b&gt;/, 'message text is escaped, never HTML');
  assert.doesNotMatch(html, /No messages yet/);
});

test('TC-CHAT-07: Delete is offered on your own messages only, and a deleted one says so', async () => {
  const html = await render();
  assert.equal((html.match(/aria-label="Delete message"/g) ?? []).length, 1, 'only m-3: m-4 is already deleted');
  assert.match(html, /cu-chat-msg-deleted[^]*Message deleted/);

  const withoutDelete = await render({ onDelete: undefined });
  assert.doesNotMatch(withoutDelete, /Delete message/);
});

test('TC-CHAT-02: with sending turned off the chat is read only; an over-long draft is refused', async () => {
  const { DEFAULT_CHAT_RULES } = await vite.ssrLoadModule('/src/features/chat/index.ts');
  const readOnly = await render({ rules: { ...DEFAULT_CHAT_RULES, chatEnabled: false } });
  assert.match(readOnly, /Read only/);
  assert.match(readOnly, /Sending messages is turned off/);
  assert.doesNotMatch(readOnly, /<textarea/);

  const tooLong = await render({ rules: { ...DEFAULT_CHAT_RULES, maxMessageLength: 5 }, draft: 'abcdefg' });
  assert.match(tooLong, /2 characters over the limit of 5\./);
  assert.match(tooLong, /aria-invalid="true"/);
  assert.match(tooLong, /<button[^>]*type="submit"[^>]*disabled=""/);

  const fine = await render({ draft: 'hello' });
  assert.doesNotMatch(fine, /<button[^>]*type="submit"[^>]*disabled=""/);
  assert.match(fine, /Enter to send, Shift\+Enter for a new line/);
});

test('TC-CHAT-01: an empty chat invites a first message; errors and older pages are shown', async () => {
  const empty = await render({ messages: [] });
  assert.match(empty, /No messages yet/);

  const failed = await render({ messages: [], loadError: 'You are not a member of this group', onRetryLoad: noop });
  assert.match(failed, /Messages could not be loaded/);
  assert.match(failed, /You are not a member of this group/);
  assert.match(failed, /Try again/);
  assert.doesNotMatch(failed, /No messages yet/);

  const older = await render({ hasMore: true, sendError: 'You can send 30 messages a minute; wait a moment' });
  assert.match(older, /Load older messages/);
  assert.match(older, /Not sent/);
  assert.match(older, /You can send 30 messages a minute/);

  const reconnecting = await render({ status: 'reconnecting' });
  assert.match(reconnecting, /Reconnecting/);
});
