import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer, type ViteDevServer } from 'vite';
import type { AuthSession, KeyValueStorage } from '../src/shared/auth/index.ts';
import type { ChatMessageDto, DirectChatDto } from '../src/features/chat/types.ts';
import type { ContactDto, GroupDto } from '../src/features/groups/types.ts';

class MemoryStorage implements KeyValueStorage {
  private readonly store = new Map<string, string>();
  getItem(key: string): string | null {
    return this.store.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.store.set(key, value);
  }
  removeItem(key: string): void {
    this.store.delete(key);
  }
}

const ME = '11111111-1111-4111-8111-111111111111';
const RAVI = '22222222-2222-4222-8222-222222222222';
const ASHA = '33333333-3333-4333-8333-333333333333';
const CONV_1 = 'aaaa1111-1111-4111-8111-111111111111';
const CONV_2 = 'bbbb2222-2222-4222-8222-222222222222';
const GROUP_1 = 'cccc3333-3333-4333-8333-333333333333';

const SESSION: AuthSession = {
  accessToken: 'header.payload.sig',
  refreshToken: 'mock-refresh-token-001',
  tokenType: 'Bearer',
  expiresAtMs: Date.UTC(2030, 0, 1),
  user: {
    id: ME,
    name: 'Meera Nair',
    email: 'meera@example.com',
    phone: '+919876543210',
    region: 'in-south',
    orgId: null,
    role: 'USER',
    status: 'ACTIVE',
    avatarUrl: null,
    createdAt: '2026-12-20T10:00:00Z',
  },
};

const CONTACTS: ContactDto[] = [
  {
    userId: RAVI,
    displayName: 'Ravi Kumar',
    sharedGroupCount: 2,
    primarySharedGroupId: GROUP_1,
    primarySharedGroupName: 'Goa Trip',
  },
  {
    userId: ASHA,
    displayName: 'Asha Menon',
    sharedGroupCount: 1,
    primarySharedGroupId: GROUP_1,
    primarySharedGroupName: 'Goa Trip',
  },
];

const noop = () => undefined;

let vite: ViteDevServer;

test.before(async () => {
  vite = await createServer({
    server: { middlewareMode: true, hmr: false },
    appType: 'custom',
    optimizeDeps: { noDiscovery: true },
  });
});

test.after(async () => {
  await vite.close();
});

test('chatClient calls /api/v1/chats/direct endpoints with expected methods and URLs', async () => {
  const { createChatClient } = await vite.ssrLoadModule('/src/features/chat/chatClient.ts');
  const calls: { url: string; method: string; body?: string }[] = [];
  const fakeFetch = async (url: string, init?: RequestInit) => {
    calls.push({ url, method: init?.method ?? 'GET', body: init?.body as string | undefined });
    const payload = url.endsWith('/chats/direct') && (!init?.method || init.method === 'GET')
      ? [{ conversationId: CONV_1, peerUserId: RAVI, createdAt: '2026-12-25T10:00:00Z', canSend: true, readOnlyReason: null }]
      : { conversationId: CONV_1, peerUserId: RAVI, createdAt: '2026-12-25T10:00:00Z', canSend: true, readOnlyReason: null };
    return new Response(JSON.stringify(payload), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };

  const client = createChatClient(fakeFetch, 'https://localhost:9443/api/v1');
  const opened = await client.openDirectChat(RAVI);
  const listed = await client.listDirectChats();
  const fetched = await client.getDirectChat(CONV_1);

  assert.equal(opened.conversationId, CONV_1);
  assert.equal(listed.length, 1);
  assert.equal(fetched.peerUserId, RAVI);
  assert.equal(calls[0]!.method, 'POST');
  assert.equal(calls[0]!.url, 'https://localhost:9443/api/v1/chats/direct');
  assert.deepEqual(JSON.parse(calls[0]!.body ?? '{}'), { targetUserId: RAVI });
  assert.equal(calls[1]!.method, 'GET');
  assert.equal(calls[1]!.url, 'https://localhost:9443/api/v1/chats/direct');
  assert.equal(calls[2]!.url, `https://localhost:9443/api/v1/chats/direct/${CONV_1}`);
});

test('chats-direct route matches /chats/:conversationId and requires auth', async () => {
  const { matchRoute } = await vite.ssrLoadModule('/src/app/routes.tsx');
  const match = matchRoute(`/chats/${CONV_1}`);
  assert.equal(match?.route.id, 'chats-direct');
  assert.equal(match?.route.requiresAuth, true);
  assert.equal(match?.params.conversationId, CONV_1);
});

test('buildUnifiedSidebarItems merges groups and direct chats sorted by last message or name', async () => {
  const { buildUnifiedSidebarItems } = await vite.ssrLoadModule('/src/features/groups/sidebarItems.ts');

  const groups: GroupDto[] = [
    {
      id: GROUP_1,
      name: 'Goa Trip',
      ownerId: ME,
      memberCount: 4,
      createdAt: '2026-12-20T09:00:00Z',
      updatedAt: '2026-12-25T10:00:00Z',
    },
  ];
  const directs: DirectChatDto[] = [
    { conversationId: CONV_1, peerUserId: RAVI, createdAt: '2026-12-25T08:00:00Z', canSend: true },
    { conversationId: CONV_2, peerUserId: ASHA, createdAt: '2026-12-25T07:00:00Z', canSend: false },
  ];
  const contactsById = new Map(CONTACTS.map((c) => [c.userId, c]));
  const previews = {
    [CONV_1]: {
      unread: 2,
      last: {
        messageId: 'm-1',
        groupId: CONV_1,
        senderId: RAVI,
        type: 'TEXT' as const,
        body: 'See you soon',
        createdAt: '2026-12-25T12:00:00Z',
        deleted: false,
      },
    },
    [GROUP_1]: {
      unread: 0,
      last: {
        messageId: 'm-2',
        groupId: GROUP_1,
        senderId: ME,
        type: 'TEXT' as const,
        body: 'Booked',
        createdAt: '2026-12-25T11:00:00Z',
        deleted: false,
      },
    },
  };

  const byRecent = buildUnifiedSidebarItems(groups, directs, contactsById, previews, 'recent', '');
  assert.deepEqual(byRecent.map((item: { id: string; kind: string; name: string }) => [item.kind, item.name]), [
    ['direct', 'Ravi Kumar'],
    ['group', 'Goa Trip'],
    ['direct', 'Asha Menon'],
  ]);

  const byName = buildUnifiedSidebarItems(groups, directs, contactsById, previews, 'name', '');
  assert.deepEqual(byName.map((item: { name: string }) => item.name), [
    'Asha Menon',
    'Goa Trip',
    'Ravi Kumar',
  ]);

  const filteredDirects = buildUnifiedSidebarItems([], directs, contactsById, previews, 'recent', 'see you');
  assert.deepEqual(filteredDirects.map((item: { id: string }) => item.id), [CONV_1]);
  const filteredByName = buildUnifiedSidebarItems([], directs, contactsById, previews, 'recent', 'asha');
  assert.deepEqual(filteredByName.map((item: { id: string }) => item.id), [CONV_2]);
});

test('Direct ChatView stays readable when blocked or disabled and omits polls', async () => {
  const { ChatView, DEFAULT_CHAT_RULES } = await vite.ssrLoadModule('/src/features/chat/index.ts');

  const messages: ChatMessageDto[] = [
    {
      messageId: 'm-1',
      groupId: CONV_1,
      senderId: RAVI,
      type: 'TEXT',
      body: 'Message before block',
      createdAt: '2026-12-25T10:00:00Z',
      deleted: false,
    },
    {
      messageId: 'm-2',
      groupId: CONV_1,
      senderId: null,
      type: 'SYSTEM',
      body: 'Missed call',
      createdAt: '2026-12-25T10:05:00Z',
      deleted: false,
    },
  ];

  const blockedHtml = renderToStaticMarkup(
    React.createElement(ChatView, {
      conversationKind: 'DIRECT',
      messages,
      namesById: new Map([[RAVI, 'Ravi Kumar']]),
      currentUserId: ME,
      rules: { ...DEFAULT_CHAT_RULES, directMessagesEnabled: true },
      status: 'live',
      draft: '',
      readOnlyReason: 'You cannot send messages in this conversation. History stays readable.',
      onDraftChange: noop,
      onSend: noop,
      onVotePoll: noop,
      onReact: noop,
      onEdit: noop,
      onPinToggle: noop,
    }),
  );
  assert.match(blockedHtml, /Message before block/);
  assert.match(blockedHtml, /Missed call/);
  assert.match(blockedHtml, /Read only/);
  assert.match(blockedHtml, /You cannot send messages in this conversation/);
  assert.doesNotMatch(blockedHtml, /<textarea/);

  const ruleOffHtml = renderToStaticMarkup(
    React.createElement(ChatView, {
      conversationKind: 'DIRECT',
      messages,
      namesById: new Map([[RAVI, 'Ravi Kumar']]),
      currentUserId: ME,
      rules: { ...DEFAULT_CHAT_RULES, directMessagesEnabled: false },
      status: 'live',
      draft: '',
      onDraftChange: noop,
      onSend: noop,
    }),
  );
  assert.match(ruleOffHtml, /Direct messages are turned off/);
  assert.doesNotMatch(ruleOffHtml, /<textarea/);
});

test('MemberProfileModal renders Message button with RouterContext and NewDirectChatModal lists contacts', async () => {
  const { AuthClient, AuthProvider } = await vite.ssrLoadModule('/src/shared/auth/index.ts');
  const { ToastProvider } = await vite.ssrLoadModule('/src/components/ui/index.ts');
  const { CallsProvider } = await vite.ssrLoadModule('/src/features/calls/index.ts');
  const { MemberProfileModal } = await vite.ssrLoadModule('/src/features/blocks/index.ts');
  const { NewDirectChatModal } = await vite.ssrLoadModule('/src/features/chat/index.ts');
  const { RouterContext } = await vite.ssrLoadModule('/src/app/routerContext.ts');

  const wrap = (node: React.ReactNode, withRouter: boolean) => {
    const inner = React.createElement(
      ToastProvider,
      null,
      React.createElement(
        AuthProvider,
        { client: new AuthClient({ storage: new MemoryStorage() }), initialSession: SESSION },
        React.createElement(CallsProvider, { onNavigate: noop, enableSocket: false }, node),
      ),
    );
    return renderToStaticMarkup(
      withRouter
        ? React.createElement(RouterContext.Provider, { value: { currentPath: '/groups', navigate: noop } }, inner)
        : inner,
    );
  };

  const withMessage = wrap(
    React.createElement(MemberProfileModal, {
      member: { userId: RAVI, displayName: 'Ravi Kumar', role: 'MEMBER' },
      initialBlockedByMe: false,
      onClose: noop,
    }),
    true,
  );
  assert.match(withMessage, /aria-label="Message Ravi Kumar"/);
  assert.match(withMessage, /Audio call/);

  const blockedProfile = wrap(
    React.createElement(MemberProfileModal, {
      member: { userId: RAVI, displayName: 'Ravi Kumar', role: 'MEMBER' },
      initialBlockedByMe: true,
      onClose: noop,
    }),
    true,
  );
  assert.doesNotMatch(blockedProfile, /aria-label="Message Ravi Kumar"/);

  const pickerHtml = wrap(
    React.createElement(NewDirectChatModal, {
      open: true,
      onClose: noop,
      onNavigate: noop,
      initialContacts: CONTACTS,
    }),
    true,
  );
  assert.match(pickerHtml, /New direct message/);
  assert.match(pickerHtml, /Ravi Kumar/);
  assert.match(pickerHtml, /Asha Menon/);
});
