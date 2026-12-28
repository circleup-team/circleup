import assert from 'node:assert/strict';
import test from 'node:test';
import { createServer, type ViteDevServer } from 'vite';
import { directChatPath } from '../src/features/chat/directChatNavigation.ts';
import { groupTabPath } from '../src/features/groups/groupTabs.ts';

let vite: ViteDevServer;
test.before(async () => {
  vite = await createServer({ server: { middlewareMode: true, hmr: false }, appType: 'custom', optimizeDeps: { noDiscovery: true } });
});
test.after(async () => {
  await vite.close();
});

test('every part of a group and of a personal chat has a path of its own, so Back leads to its info page', async () => {
  const { matchRoute } = await vite.ssrLoadModule('/src/app/routes.tsx');
  const group = (['overview', 'chat', 'info', 'events', 'expenses', 'payments', 'map', 'invites'] as const).map((tab) => groupTabPath('g 1', tab));
  const direct = (['chat', 'info', 'events', 'expenses', 'payments', 'map', 'media', 'videos', 'folders'] as const).map((view) => directChatPath('c1', view));
  const paths = [...group, '/groups/g%201/media', '/groups/g%201/videos', '/groups/g%201/folders', ...direct];
  const ids = paths.map((path) => matchRoute(path)?.route.id);
  assert.equal(new Set(ids).size, paths.length, ids.join());
  assert.ok(!ids.includes(undefined));
  assert.equal(groupTabPath('g 1', 'overview'), '/groups/g%201');
});
