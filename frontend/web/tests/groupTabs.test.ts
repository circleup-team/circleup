import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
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
  const { isWorkspaceFillRoute, matchRoute } = await vite.ssrLoadModule('/src/app/routes.tsx');
  const group = (['overview', 'chat', 'info', 'events', 'expenses', 'payments', 'map', 'invites'] as const).map((tab) => groupTabPath('g 1', tab));
  const direct = (['chat', 'info', 'events', 'expenses', 'payments', 'map', 'media', 'videos', 'folders'] as const).map((view) => directChatPath('c1', view));
  const paths = [...group, '/groups/g%201/media', '/groups/g%201/videos', '/groups/g%201/folders', ...direct];
  const ids = paths.map((path) => matchRoute(path)?.route.id);
  assert.equal(new Set(ids).size, paths.length, ids.join());
  assert.ok(!ids.includes(undefined));
  for (const id of ids) {
    assert.equal(isWorkspaceFillRoute(id), true, `expected ${id} to render without outer AppLayout header`);
  }
  assert.equal(isWorkspaceFillRoute('groups'), false);
  assert.equal(isWorkspaceFillRoute('events'), false);
  assert.equal(groupTabPath('g 1', 'overview'), '/groups/g%201');
});

test('shouldPopHistory prevents back loops between section pages and info page', async () => {
  const { shouldPopHistory } = await vite.ssrLoadModule('/src/app/routerContext.ts');
  const infoPath = '/groups/g1/info';
  const chatPath = '/groups/g1/chat';
  const isChatParent = (from: string) => from === chatPath || from === '/groups/g1' || from === '/groups';

  assert.equal(shouldPopHistory(infoPath, infoPath), true);
  assert.equal(shouldPopHistory(chatPath, infoPath), false);
  assert.equal(shouldPopHistory('/groups/g1/folders', isChatParent), false);
  assert.equal(shouldPopHistory('/groups/g1/expenses', isChatParent), false);
  assert.equal(shouldPopHistory(chatPath, isChatParent), true);
  assert.equal(shouldPopHistory(undefined, isChatParent), false);
});

test('Media, Videos, and Folders pages render a single Back button, Media tabs, and wire onBack to Info', async () => {
  const { matchRoute } = await vite.ssrLoadModule('/src/app/routes.tsx');
  const { AuthClient, AuthProvider } = await vite.ssrLoadModule('/src/shared/auth/index.ts');

  for (const [path, title] of [
    ['/groups/g1/media', 'Media'],
    ['/groups/g1/videos', 'Videos'],
    ['/groups/g1/folders', 'Folders'],
  ] as const) {
    const matched = matchRoute(path);
    assert.ok(matched);
    let backArgs: { fallback: string; onlyIfFrom?: unknown } | null = null;
    const element = matched.route.render({
      params: matched.params,
      currentPath: path,
      navigate: () => undefined,
      back: (fallback: string, options?: { onlyIfFrom?: unknown }) => {
        backArgs = { fallback, onlyIfFrom: options?.onlyIfFrom };
      },
    }) as React.ReactElement<{ onBack?: () => void }>;
    element.props.onBack?.();
    assert.deepEqual(backArgs, { fallback: '/groups/g1/info', onlyIfFrom: '/groups/g1/info' });

    const html = renderToStaticMarkup(
      React.createElement(
        AuthProvider,
        { client: new AuthClient({ storage: null }), initialSession: null },
        element,
      ),
    );
    const backMatches = html.match(/aria-label="Back"/g) ?? [];
    assert.equal(backMatches.length, 1, `${title} should render exactly one Back button`);
    if (path === '/groups/g1/media' || path === '/groups/g1/videos') {
      assert.match(html, /Photos.*Videos.*Audio/s, `${title} should offer Photos, Videos, and Audio tabs`);
    }
    if (path === '/groups/g1/videos') {
      assert.match(html, /Shared videos/);
    }
  }
});

test('isAudioAttachment matches voice notes and audio files while excluding view-once items', async () => {
  const { isAudioAttachment } = await vite.ssrLoadModule('/src/features/chat/SharedMedia.tsx');
  assert.equal(isAudioAttachment({ kind: 'VOICE', contentType: 'audio/webm', fileName: 'voice.webm' }), true);
  assert.equal(isAudioAttachment({ kind: 'FILE', contentType: 'audio/mpeg', fileName: 'song.mp3' }), true);
  assert.equal(isAudioAttachment({ kind: 'FILE', contentType: 'application/octet-stream', fileName: 'clip.m4a' }), true);
  assert.equal(isAudioAttachment({ kind: 'FILE', contentType: 'video/mp4', fileName: 'clip.mp4' }), false);
  assert.equal(isAudioAttachment({ kind: 'VOICE', contentType: 'audio/webm', fileName: 'voice.webm', viewOnce: true }), false);
});
