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

test('poll messages render options, live percentages, voted state, and total votes', async () => {
  const pollMsg: ChatMessageDto = {
    messageId: 'm-poll-1',
    groupId: GROUP,
    senderId: RAVI,
    type: 'POLL',
    body: 'Where should we meet?',
    createdAt: '2026-12-24T09:10:00Z',
    deleted: false,
    poll: {
      messageId: 'm-poll-1',
      question: 'Where should we meet?',
      allowMultiple: false,
      closed: false,
      totalVotes: 3,
      options: [
        { id: 'opt-1', label: 'Beach shack', voteCount: 2, votedByMe: true },
        { id: 'opt-2', label: 'Hillside cafe', voteCount: 1, votedByMe: false },
      ],
    },
  };

  const html = await render({ messages: [pollMsg], onVotePoll: noop });
  assert.match(html, /Where should we meet\?/);
  assert.match(html, /Single choice/);
  assert.match(html, /aria-pressed="true"[^>]*cu-chat-poll-option-voted/);
  assert.match(html, /Beach shack/);
  assert.match(html, /67%/);
  assert.match(html, /Hillside cafe/);
  assert.match(html, /33%/);
  assert.match(html, /3 votes/);
});

test('every card type shows what it is and its preview, with the time and ticks', async () => {
  const labels = {
    PHOTO: 'Photo', VOICE: 'Voice message', FILE: 'File', EXPENSE: 'Expense',
    EVENT: 'Event', LOCATION: 'Location', PAYMENT: 'Payment',
  } as const;
  for (const [type, label] of Object.entries(labels) as [keyof typeof labels, string][]) {
    const card: ChatMessageDto = { ...MESSAGES[1]!, type, body: 'The preview', referenceId: 'ref-1' };
    const html = await render({ messages: [card] });
    assert.match(html, new RegExp(`class="cu-chat-card">.*<strong>${label}</strong><span>The preview</span>`), type);
    assert.match(html, /title="Sent"/, type);
    assert.match(html, /aria-label="Delete message"/, `${type} can be deleted by its sender`);
  }
});

test('a deleted card and a type from a newer server fall back to text', async () => {
  const deleted = await render({ messages: [{ ...MESSAGES[0]!, type: 'EXPENSE', body: null, deleted: true }] });
  assert.match(deleted, /cu-chat-msg-body">Message deleted/);
  assert.doesNotMatch(deleted, /cu-chat-card/);
  const unknown = await render({
    messages: [{ ...MESSAGES[0]!, type: 'STICKER' as ChatMessageDto['type'], body: 'A sticker' }],
  });
  assert.match(unknown, /cu-chat-msg-body">A sticker/);
});

test('live frames are read for every message type and no other', async () => {
  const { CHAT_MESSAGE_TYPES, parseChatFrame } = await vite.ssrLoadModule('/src/features/chat/index.ts');
  for (const type of CHAT_MESSAGE_TYPES) {
    const frame = { type: 'MESSAGE', groupId: GROUP, message: { ...MESSAGES[0]!, type } };
    assert.equal(parseChatFrame(JSON.stringify(frame))?.message.type, type);
  }
  assert.equal(parseChatFrame({ type: 'MESSAGE', groupId: GROUP, message: { ...MESSAGES[0]!, type: 'NOPE' } }), null);
});

test('CreatePollModal renders question, dynamic options, and multiple-choice toggle', async () => {
  const { CreatePollModal } = await vite.ssrLoadModule('/src/features/chat/index.ts');
  const html = renderToStaticMarkup(
    React.createElement(CreatePollModal, {
      open: true,
      onClose: noop,
      onSubmit: async () => undefined,
    }),
  );
  assert.match(html, /Create poll/);
  assert.match(html, /Question/);
  assert.match(html, /Option 1/);
  assert.match(html, /Option 2/);
  assert.match(html, /\+ Add option/);
  assert.match(html, /Allow multiple answers/);
});

test('poll WebSocket frames, live counts, and optimistic votes preserve viewer state', async () => {
  const { applyOptimisticPollVote, applyPollUpdate, parseChatFrame, pollOptionPercent } = await vite.ssrLoadModule(
    '/src/features/chat/index.ts',
  );

  assert.equal(pollOptionPercent(2, 3), 67);
  assert.equal(pollOptionPercent(0, 0), 0);

  const initial: ChatMessageDto[] = [
    {
      messageId: 'm-poll-1',
      groupId: GROUP,
      senderId: RAVI,
      type: 'POLL',
      body: 'Q?',
      createdAt: '2026-12-24T09:10:00Z',
      deleted: false,
      poll: {
        messageId: 'm-poll-1',
        question: 'Q?',
        allowMultiple: false,
        closed: false,
        totalVotes: 1,
        options: [
          { id: 'opt-1', label: 'A', voteCount: 1, votedByMe: true },
          { id: 'opt-2', label: 'B', voteCount: 0, votedByMe: false },
        ],
      },
    },
  ];

  // Optimistic single-choice switch moves my vote from opt-1 to opt-2 cleanly.
  const switched = applyOptimisticPollVote(initial, 'm-poll-1', 'opt-2');
  assert.equal(switched[0].poll.totalVotes, 1);
  assert.equal(switched[0].poll.options[0].votedByMe, false);
  assert.equal(switched[0].poll.options[1].votedByMe, true);

  // Incoming POLL_UPDATED from another user updates counts while preserving my own votedByMe.
  const frame = parseChatFrame({
    type: 'POLL_UPDATED',
    groupId: GROUP,
    messageId: 'm-poll-1',
    userId: RAVI,
    selectedOptionIds: ['opt-1'],
    poll: {
      messageId: 'm-poll-1',
      question: 'Q?',
      allowMultiple: false,
      closed: false,
      totalVotes: 2,
      options: [
        { id: 'opt-1', label: 'A', voteCount: 1, votedByMe: false },
        { id: 'opt-2', label: 'B', voteCount: 1, votedByMe: false },
      ],
    },
  });
  assert.equal(frame?.type, 'POLL_UPDATED');

  const updated = applyPollUpdate(switched, frame, ME);
  assert.equal(updated[0].poll.totalVotes, 2);
  assert.equal(updated[0].poll.options[0].votedByMe, false);
  assert.equal(updated[0].poll.options[1].votedByMe, true);

  // Same-user POLL_UPDATED from another tab syncs selectedOptionIds.
  const ownTab = applyPollUpdate(
    updated,
    { ...frame, userId: ME, selectedOptionIds: ['opt-1'] },
    ME,
  );
  assert.equal(ownTab[0].poll.options[0].votedByMe, true);
  assert.equal(ownTab[0].poll.options[1].votedByMe, false);
});

test('chatClient calls /polls create, vote, and delete vote endpoints', async () => {
  const { createChatClient } = await vite.ssrLoadModule('/src/features/chat/index.ts');
  const calls: { url: string; method: string; body?: string }[] = [];
  const fakeFetch = async (url: string, init?: RequestInit) => {
    calls.push({ url, method: init?.method ?? 'GET', body: init?.body as string | undefined });
    return new Response(
      JSON.stringify({
        messageId: 'm-poll-1',
        groupId: GROUP,
        senderId: ME,
        type: 'POLL',
        body: 'Dinner?',
        createdAt: '2026-12-24T09:10:00Z',
        deleted: false,
        poll: { messageId: 'm-poll-1', question: 'Dinner?', allowMultiple: false, closed: false, options: [], totalVotes: 0 },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  };

  const client = createChatClient(fakeFetch, 'https://localhost:9443/api/v1');
  await client.createPoll(GROUP, { question: 'Dinner?', options: ['Pizza', 'Tacos'], allowMultiple: false });
  await client.votePoll(GROUP, 'm-poll-1', 'opt-1');
  await client.removePollVote(GROUP, 'm-poll-1');

  assert.equal(calls[0].method, 'POST');
  assert.equal(calls[0].url, `https://localhost:9443/api/v1/groups/${GROUP}/polls`);
  assert.equal(calls[1].method, 'POST');
  assert.equal(calls[1].url, `https://localhost:9443/api/v1/groups/${GROUP}/polls/m-poll-1/vote`);
  assert.equal(calls[2].method, 'DELETE');
  assert.equal(calls[2].url, `https://localhost:9443/api/v1/groups/${GROUP}/polls/m-poll-1/vote`);
});

test('edited label, forwarded tag, pinned bar, and composer edit banner render cleanly', async () => {
  const editedAndForwarded: ChatMessageDto = {
    messageId: 'm-10',
    groupId: GROUP,
    senderId: ME,
    type: 'TEXT',
    body: 'Meet at terminal 2',
    createdAt: '2026-12-25T10:00:00Z',
    deleted: false,
    editedAt: '2026-12-25T10:02:00Z',
    forwardedFromGroupId: '99999999-9999-4999-8999-999999999999',
    pinnedAt: '2026-12-25T10:03:00Z',
    pinnedBy: RAVI,
  };

  const adminHtml = await render({
    messages: [editedAndForwarded],
    pinnedMessage: editedAndForwarded,
    canPin: true,
    editingMessage: editedAndForwarded,
    onEdit: noop,
    onPinToggle: noop,
    onForward: noop,
  });

  assert.match(adminHtml, /class="cu-chat-pinned-bar"/);
  assert.match(adminHtml, /Pinned message/);
  assert.match(adminHtml, /Meet at terminal 2/);
  assert.match(adminHtml, /aria-label="Unpin message"/);
  assert.match(adminHtml, /class="cu-chat-edited">edited<\/span>/);
  assert.match(adminHtml, /class="cu-chat-forwarded"[^]*Forwarded/);
  assert.match(adminHtml, /Editing message/);
  assert.match(adminHtml, /aria-label="Save edit"/);
  assert.match(adminHtml, /aria-label="Cancel edit"/);

  const memberHtml = await render({
    messages: [editedAndForwarded],
    pinnedMessage: editedAndForwarded,
    canPin: false,
    onPinToggle: noop,
  });
  assert.match(memberHtml, /Pinned message/);
  assert.doesNotMatch(memberHtml, /aria-label="Unpin message"/);
});

test('ForwardMessageModal lists other groups and parses MESSAGE_EDITED / PINNED / UNPINNED frames', async () => {
  const {
    ForwardMessageModal,
    canEditMessage,
    canForwardMessage,
    canPinMessage,
    latestPinnedMessage,
    parseChatFrame,
    createChatClient,
  } = await vite.ssrLoadModule('/src/features/chat/index.ts');
  const { AuthClient, AuthProvider } = await vite.ssrLoadModule('/src/shared/auth/index.ts');

  const msg: ChatMessageDto = {
    messageId: 'm-11',
    groupId: GROUP,
    senderId: ME,
    type: 'TEXT',
    body: 'Packing checklist ready',
    createdAt: '2026-12-25T10:00:00Z',
    deleted: false,
  };

  const modalHtml = renderToStaticMarkup(
    React.createElement(
      AuthProvider,
      { client: new AuthClient(), initialSession: null },
      React.createElement(ForwardMessageModal, {
        message: msg,
        sourceGroupId: GROUP,
        onClose: noop,
        onForward: async () => undefined,
        groups: [
          { id: GROUP, name: 'Current Group', ownerId: ME, memberCount: 3, createdAt: '2026-12-25T00:00:00Z' },
          { id: '33333333-3333-4333-8333-333333333333', name: 'Goa Trip', ownerId: ME, memberCount: 5, createdAt: '2026-12-25T00:00:00Z' },
        ],
      }),
    ),
  );
  assert.match(modalHtml, /Forward message/);
  assert.match(modalHtml, /Goa Trip/);
  assert.doesNotMatch(modalHtml, /Current Group/);

  assert.equal(canEditMessage(msg, ME), true);
  assert.equal(canEditMessage(msg, RAVI), false);
  assert.equal(canForwardMessage(msg), true);
  assert.equal(canPinMessage(msg, true), true);
  assert.equal(canPinMessage(msg, false), false);

  const editedFrame = parseChatFrame({
    type: 'MESSAGE_EDITED',
    groupId: GROUP,
    message: { ...msg, body: 'Updated checklist', editedAt: '2026-12-25T10:01:00Z' },
  });
  assert.equal(editedFrame?.type, 'MESSAGE_EDITED');

  const pinnedFrame = parseChatFrame({
    type: 'MESSAGE_PINNED',
    groupId: GROUP,
    message: { ...msg, pinnedAt: '2026-12-25T10:02:00Z', pinnedBy: ME },
  });
  assert.equal(pinnedFrame?.type, 'MESSAGE_PINNED');
  assert.equal(latestPinnedMessage([msg, pinnedFrame.message])?.messageId, 'm-11');

  const unpinnedFrame = parseChatFrame({
    type: 'MESSAGE_UNPINNED',
    groupId: GROUP,
    message: msg,
  });
  assert.equal(unpinnedFrame?.type, 'MESSAGE_UNPINNED');
  assert.equal(latestPinnedMessage([unpinnedFrame.message]), null);

  const calls: { url: string; method: string }[] = [];
  const fakeFetch = async (url: string, init?: RequestInit) => {
    calls.push({ url, method: init?.method ?? 'GET' });
    return new Response(JSON.stringify(msg.type ? msg : []), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  const client = createChatClient(fakeFetch, 'https://localhost:9443/api/v1');
  await client.editMessage(GROUP, 'm-11', 'Updated');
  await client.pinMessage(GROUP, 'm-11', '7d');
  await client.unpinMessage(GROUP, 'm-11');
  await client.forwardMessage(GROUP, 'm-11', '33333333-3333-4333-8333-333333333333');
  await client.listPinned(GROUP);

  assert.equal(calls[0].method, 'PATCH');
  assert.equal(calls[1].method, 'POST');
  assert.match(calls[1].url, /\/messages\/m-11\/pin$/);
  assert.equal(calls[2].method, 'DELETE');
  assert.match(calls[2].url, /\/messages\/m-11\/pin$/);
  assert.equal(calls[3].method, 'POST');
  assert.match(calls[3].url, /\/messages\/m-11\/forward$/);
  assert.equal(calls[4].method, 'GET');
  assert.match(calls[4].url, /\/pinned$/);
});
