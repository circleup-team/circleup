import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer, type ViteDevServer } from 'vite';
import {
  ALBUM_DESCRIPTION_MAX_LENGTH,
  ALBUM_NAME_MAX_LENGTH,
  validateAlbumDraft,
} from '../src/features/media/albumValidation.ts';
import { createMediaClient } from '../src/features/media/mediaClient.ts';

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

test('validateAlbumDraft mirrors media-service limits and trims fields', () => {
  assert.deepEqual(validateAlbumDraft({ name: '  Goa Trip  ', description: '   ' }), {
    ok: true,
    payload: { name: 'Goa Trip', description: null },
  });
  assert.deepEqual(validateAlbumDraft({ name: 'Weekend', description: '  Beach photos  ' }), {
    ok: true,
    payload: { name: 'Weekend', description: 'Beach photos' },
  });
  assert.equal(validateAlbumDraft({ name: '', description: '' }).ok, false);
  assert.equal(validateAlbumDraft({ name: '   ', description: 'ok' }).ok, false);
  assert.equal(
    validateAlbumDraft({ name: 'a'.repeat(ALBUM_NAME_MAX_LENGTH + 1), description: '' }).ok,
    false,
  );
  assert.equal(
    validateAlbumDraft({
      name: 'Valid',
      description: 'd'.repeat(ALBUM_DESCRIPTION_MAX_LENGTH + 1),
    }).ok,
    false,
  );
});

test('createMediaClient.createAlbum posts JSON payload and surfaces backend errors', async () => {
  const calls: Array<{ url: string; method?: string; body?: string }> = [];
  const client = createMediaClient(async (url, init) => {
    calls.push({ url, method: init?.method, body: init?.body as string | undefined });
    return new Response(
      JSON.stringify({
        id: 'album-1',
        groupId: 'grp-1',
        name: 'Goa Trip',
        description: null,
        createdBy: 'usr-1',
        eventId: null,
        itemCount: 0,
        createdAt: '2026-12-27T01:45:00Z',
        updatedAt: '2026-12-27T01:45:00Z',
      }),
      { status: 201 },
    );
  }, 'https://localhost:9443/api/v1');

  const created = await client.createAlbum('grp-1', { name: 'Goa Trip', description: null });
  assert.equal(created.id, 'album-1');
  assert.deepEqual(calls, [
    {
      url: 'https://localhost:9443/api/v1/groups/grp-1/albums',
      method: 'POST',
      body: JSON.stringify({ name: 'Goa Trip', description: null }),
    },
  ]);

  const conflictClient = createMediaClient(
    async () =>
      new Response(JSON.stringify({ message: 'Maximum albums per group (20) reached (R-MED-3)' }), {
        status: 409,
      }),
    'https://localhost:9443/api/v1',
  );
  await assert.rejects(
    conflictClient.createAlbum('grp-1', { name: 'Extra', description: null }),
    /Maximum albums per group \(20\) reached/,
  );
});

test('CreateAlbumModal renders accessible form with matching max lengths when open', async () => {
  const { AuthClient, AuthProvider } = await vite.ssrLoadModule('/src/shared/auth/index.ts');
  const { ToastProvider } = await vite.ssrLoadModule('/src/components/ui/index.ts');
  const { CreateAlbumModal } = await vite.ssrLoadModule('/src/features/media/CreateAlbumModal.tsx');

  const renderModal = (open: boolean) =>
    renderToStaticMarkup(
      React.createElement(
        ToastProvider,
        null,
        React.createElement(
          AuthProvider,
          { client: new AuthClient({ storage: null }), initialSession: null },
          React.createElement(CreateAlbumModal, {
            open,
            groupId: 'grp-1',
            onClose: () => undefined,
          }),
        ),
      ),
    );

  const openHtml = renderModal(true);
  assert.match(openHtml, /Create Album/);
  assert.match(openHtml, /Album name/);
  assert.match(openHtml, /Description \(optional\)/);
  assert.match(openHtml, /maxLength="120"/);
  assert.match(openHtml, /maxLength="2000"/);
  assert.match(openHtml, /<button[^>]*type="submit"[^>]*><span>Create album<\/span><\/button>/);

  assert.equal(renderModal(false), '');
});
