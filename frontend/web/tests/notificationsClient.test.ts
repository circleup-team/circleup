import assert from 'node:assert/strict';
import test from 'node:test';
import { createNotificationsClient } from '../src/features/notifications/notificationsClient.ts';
import { resolveNotificationTarget } from '../src/features/notifications/notificationTarget.ts';

// APISIX routes only /api/v1/notifications and /api/v1/notifications/* to Group Service, so the
// bell's list, unread count and read actions must use those paths (CP3 found 404s on /api/notifications).
test('notifications client calls the /api/v1/notifications paths that APISIX routes', async () => {
  const calls: Array<[string, string]> = [];
  const replies: Record<string, unknown> = {
    list: { items: [], page: 0, size: 25, totalElements: 0, totalPages: 0 },
    count: { unreadCount: 3 },
    read: { id: 'n-1', read: true },
    all: { updatedCount: 2 },
  };
  const client = createNotificationsClient(async (url, init) => {
    calls.push([init?.method ?? 'GET', url]);
    const key = url.includes('unread-count') ? 'count' : url.endsWith('/read') ? 'read' : url.endsWith('read-all') ? 'all' : 'list';
    return new Response(JSON.stringify(replies[key]), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }, 'https://localhost:5173/api/v1');

  await client.listNotifications({ page: 1, size: 10, unreadOnly: true });
  assert.equal(await client.getUnreadCount(), 3);
  await client.markAsRead('n-1');
  assert.equal(await client.markAllAsRead(), 2);

  assert.deepEqual(calls, [
    ['GET', 'https://localhost:5173/api/v1/notifications?page=1&size=10&unreadOnly=true'],
    ['GET', 'https://localhost:5173/api/v1/notifications/unread-count'],
    ['POST', 'https://localhost:5173/api/v1/notifications/n-1/read'],
    ['POST', 'https://localhost:5173/api/v1/notifications/read-all'],
  ]);
});

test('a chat notification opens the group or direct chat, any other one the group', () => {
  const chat = { notificationType: 'CHAT_MESSAGE', groupId: 'g 1', data: null };
  assert.equal(resolveNotificationTarget(chat), '/groups/g%201/chat');
  assert.equal(resolveNotificationTarget({ ...chat, groupId: null, data: { groupId: 'g-2' } }), '/groups/g-2/chat');
  assert.equal(
    resolveNotificationTarget({
      notificationType: 'CHAT_MESSAGE',
      groupId: null,
      data: { conversationId: 'dm 1', callScope: 'DIRECT' },
    }),
    '/chats/dm%201',
  );
  assert.equal(resolveNotificationTarget({ ...chat, notificationType: 'GROUP_INVITE' }), '/groups/g%201');
  assert.equal(resolveNotificationTarget({ ...chat, groupId: null }), null);
});

test('the Notifications page keeps the read ones and offers the older ones', async () => {
  const { createServer } = await import('vite');
  const React = (await import('react')).default;
  const { renderToStaticMarkup } = await import('react-dom/server');
  const vite = await createServer({ server: { middlewareMode: true, hmr: false }, appType: 'custom', logLevel: 'error' });
  try {
    const { NotificationsPage } = await vite.ssrLoadModule('/src/features/notifications/NotificationsPage.tsx');
    const { NotificationsContext } = await vite.ssrLoadModule('/src/features/notifications/notificationsContext.ts');
    const { ToastProvider } = await vite.ssrLoadModule('/src/components/ui/index.ts');
    const item = {
      id: 'n', userId: 'u', groupId: null, notificationType: 'CALL_ENDED', title: 'Call ended',
      message: 'The group call has ended', data: {}, read: true, createdAt: '2026-12-26T10:00:00Z',
    };
    const render = (hasMore: boolean) =>
      renderToStaticMarkup(
        React.createElement(NotificationsContext.Provider, {
          value: { notifications: [item], unreadCount: 0, total: 120, hasMore, loading: false, socketStatus: 'connected' },
        }, React.createElement(ToastProvider, null, React.createElement(NotificationsPage, { onNavigate: () => undefined }))),
      );
    assert.match(render(true), /All \(120\)/);
    assert.match(render(true), /The group call has ended/);
    assert.match(render(true), /Show older notifications/);
    assert.doesNotMatch(render(false), /Show older notifications/);
  } finally {
    await vite.close();
  }
});
