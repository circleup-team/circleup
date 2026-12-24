import assert from 'node:assert/strict';
import test from 'node:test';
import { createNotificationsClient } from '../src/features/notifications/notificationsClient.ts';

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
