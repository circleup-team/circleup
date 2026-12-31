import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer, type ViteDevServer } from 'vite';
import {
  FOLDER_DESCRIPTION_MAX_LENGTH,
  FOLDER_NAME_MAX_LENGTH,
  validateFolderDraft,
} from '../src/features/media/folderValidation.ts';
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

test('validateFolderDraft mirrors media-service limits and trims fields', () => {
  assert.deepEqual(validateFolderDraft({ name: '  Goa Trip  ', description: '   ' }), {
    ok: true,
    payload: { name: 'Goa Trip', description: null },
  });
  assert.deepEqual(validateFolderDraft({ name: 'Weekend', description: '  Beach photos  ' }), {
    ok: true,
    payload: { name: 'Weekend', description: 'Beach photos' },
  });
  assert.equal(validateFolderDraft({ name: '', description: '' }).ok, false);
  assert.equal(validateFolderDraft({ name: '   ', description: 'ok' }).ok, false);
  assert.equal(
    validateFolderDraft({ name: 'a'.repeat(FOLDER_NAME_MAX_LENGTH + 1), description: '' }).ok,
    false,
  );
  assert.equal(
    validateFolderDraft({
      name: 'Valid',
      description: 'd'.repeat(FOLDER_DESCRIPTION_MAX_LENGTH + 1),
    }).ok,
    false,
  );
});

test('createMediaClient.createFolder posts JSON payload and surfaces backend errors', async () => {
  const calls: Array<{ url: string; method?: string; body?: string }> = [];
  const client = createMediaClient(async (url, init) => {
    calls.push({ url, method: init?.method, body: init?.body as string | undefined });
    return new Response(
      JSON.stringify({
        id: 'folder-1',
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

  const created = await client.createFolder('grp-1', { name: 'Goa Trip', description: null });
  assert.equal(created.id, 'folder-1');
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
    conflictClient.createFolder('grp-1', { name: 'Extra', description: null }),
    /Maximum albums per group \(20\) reached/,
  );
});

test('CreateFolderModal renders accessible form with matching max lengths when open', async () => {
  const { AuthClient, AuthProvider } = await vite.ssrLoadModule('/src/shared/auth/index.ts');
  const { ToastProvider } = await vite.ssrLoadModule('/src/components/ui/index.ts');
  const { CreateFolderModal } = await vite.ssrLoadModule('/src/features/media/CreateFolderModal.tsx');

  const renderModal = (open: boolean) =>
    renderToStaticMarkup(
      React.createElement(
        ToastProvider,
        null,
        React.createElement(
          AuthProvider,
          { client: new AuthClient({ storage: null }), initialSession: null },
          React.createElement(CreateFolderModal, {
            open,
            groupId: 'grp-1',
            onClose: () => undefined,
          }),
        ),
      ),
    );

  const openHtml = renderModal(true);
  assert.match(openHtml, /Create Folder/);
  assert.match(openHtml, /Folder name/);
  assert.match(openHtml, /Description \(optional\)/);
  assert.match(openHtml, /maxLength="120"/);
  assert.match(openHtml, /maxLength="2000"/);
  assert.match(openHtml, /<button[^>]*type="submit"[^>]*><span>Create folder<\/span><\/button>/);

  assert.equal(renderModal(false), '');
});

test('folder item helpers classify photos, videos, and files and infer MIME types', async () => {
  const {
    folderItemBadgeLabel,
    folderItemDisplayName,
    folderItemKind,
    resolveFolderUploadContentType,
  } = await vite.ssrLoadModule('/src/features/media/folderItemType.ts');

  assert.equal(folderItemKind({ contentType: 'image/jpeg', objectKey: 'a.jpg' }), 'PHOTO');
  assert.equal(folderItemKind({ contentType: 'video/mp4', objectKey: 'clip.mp4' }), 'VIDEO');
  assert.equal(folderItemKind({ contentType: 'application/octet-stream', fileName: 'demo.webm' }), 'VIDEO');
  assert.equal(folderItemKind({ contentType: 'application/pdf', fileName: 'plan.pdf' }), 'FILE');

  assert.equal(resolveFolderUploadContentType({ type: '', name: 'notes.pdf' }), 'application/pdf');
  assert.equal(resolveFolderUploadContentType({ type: 'application/octet-stream', name: 'movie.mp4' }), 'video/mp4');
  assert.equal(resolveFolderUploadContentType({ type: 'image/png', name: 'shot.png' }), 'image/png');

  assert.equal(folderItemDisplayName({ fileName: 'report.pdf', objectKey: 'groups/g/albums/a/123.pdf' }), 'report.pdf');
  assert.equal(folderItemDisplayName({ fileName: null, objectKey: 'groups/g/albums/a/123.jpg' }), '123.jpg');
  assert.equal(folderItemBadgeLabel({ fileName: 'slides.pptx', objectKey: 'x.pptx' }), 'PPTX');
});
