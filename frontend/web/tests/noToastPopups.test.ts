import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer, type ViteDevServer } from 'vite';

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

test('ToastProvider suppresses toast popups across the app', async () => {
  const { ToastProvider, useToast } = await vite.ssrLoadModule('/src/components/ui/index.ts');

  let capturedContext: { toasts: unknown[]; showToast: (t: { tone: 'success'; title: string; message: string }) => string } | null = null;
  function Probe() {
    const ctx = useToast();
    capturedContext = ctx;
    return React.createElement('div', null, 'probe');
  }

  const html = renderToStaticMarkup(
    React.createElement(ToastProvider, null, React.createElement(Probe)),
  );

  assert.doesNotMatch(html, /cu-toast-region/);
  assert.ok(capturedContext);
  const id = (capturedContext as NonNullable<typeof capturedContext>).showToast({
    tone: 'success',
    title: 'Group created',
    message: '"Weekend Hikers" is ready.',
  });
  assert.equal(typeof id, 'string');
  assert.deepEqual((capturedContext as NonNullable<typeof capturedContext>).toasts, []);
});

test('GroupFormModal renders group form without toast hooks or popups', async () => {
  const { ToastProvider } = await vite.ssrLoadModule('/src/components/ui/index.ts');
  const { GroupFormModal } = await vite.ssrLoadModule('/src/features/groups/GroupFormModal.tsx');

  const html = renderToStaticMarkup(
    React.createElement(
      ToastProvider,
      null,
      React.createElement(GroupFormModal, {
        open: true,
        mode: 'create',
        onClose: () => undefined,
        onSaved: () => undefined,
        client: {} as never,
      }),
    ),
  );

  assert.match(html, /Create a new group/);
  assert.doesNotMatch(html, /cu-toast-region/);
});
