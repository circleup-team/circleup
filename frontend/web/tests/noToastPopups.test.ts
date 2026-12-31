import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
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

test('ToastProvider suppresses toast popups across the app, apart from the three short notices', async () => {
  const { ToastProvider, useToast } = await vite.ssrLoadModule('/src/components/ui/index.ts');

  let capturedContext: { toasts: unknown[]; showToast: (t: { tone: 'success'; title: string; message: string }) => string; showNotice: unknown } | null = null;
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
  assert.equal(typeof (capturedContext as NonNullable<typeof capturedContext>).showNotice, 'function');
});

test('only "Saved", "Group created" and "Link copied" are shown as notices', () => {
  const root = new URL('../src/', import.meta.url);
  const texts = new Set<string>();
  for (const file of readdirSync(root, { recursive: true, encoding: 'utf8' })) {
    if (!/\.tsx?$/.test(file)) continue;
    const source = readFileSync(new URL(file.replaceAll('\\', '/'), root), 'utf8');
    for (const [, args = ''] of source.matchAll(/showNotice\(([^)]*)\)/g)) {
      for (const [, text = ''] of args.matchAll(/'([^']+)'/g)) if (/^[A-Z]/.test(text)) texts.add(text);
    }
  }
  assert.deepEqual([...texts].sort(), ['Group created', 'Link copied', 'Saved']);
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
