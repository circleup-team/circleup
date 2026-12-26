import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer, type ViteDevServer } from 'vite';
import { BRAND_NAME } from '../src/shared/brand.ts';

let vite: ViteDevServer;
let render: (props?: Record<string, unknown>) => string;
test.before(async () => {
  vite = await createServer({ server: { middlewareMode: true, hmr: false }, appType: 'custom', logLevel: 'error' });
  const { BrandLogo } = await vite.ssrLoadModule('/src/components/ui/BrandLogo.tsx');
  render = (props) => renderToStaticMarkup(React.createElement(BrandLogo, props));
});
test.after(async () => {
  await vite.close();
});

test('the small logo is used under 48 px, the full one from there on, unless chosen', () => {
  assert.match(render({ size: 47 }), /data-variant="small"/);
  assert.match(render({ size: 48 }), /data-variant="full"/);
  assert.match(render({ size: 24, variant: 'full' }), /data-variant="full"/);
  assert.match(render({ size: 96, variant: 'small' }), /data-variant="small"/);
});

test('the logo is named once: by its label, or by the text next to it', () => {
  assert.match(render(), new RegExp(`role="img" aria-label="${BRAND_NAME}"`));
  const withName = render({ withName: true });
  assert.match(withName, /<svg[^>]*aria-hidden="true"/);
  assert.match(withName, new RegExp(`>${BRAND_NAME}</span>`));
  assert.doesNotMatch(withName, /aria-label/);
  assert.doesNotMatch(render({ decorative: true }), /role=|aria-label/);
});

test('two logos on one page have a gradient each', async () => {
  const { BrandLogo } = await vite.ssrLoadModule('/src/components/ui/BrandLogo.tsx');
  const html = renderToStaticMarkup(
    React.createElement('div', null, React.createElement(BrandLogo), React.createElement(BrandLogo)),
  );
  const ids = [...html.matchAll(/<linearGradient id="([^"]+)"/g)].map(([, id]) => id);
  const used = [...html.matchAll(/url\(#([^)]+)\)/g)].map(([, id]) => id);
  assert.equal(new Set(ids).size, 2);
  assert.deepEqual(used, ids);
});

test('the shapes are those of the logo files', () => {
  const shapes = (svg: string) =>
    [...svg.replace(/<metadata>[\s\S]*<\/metadata>/, '').matchAll(/<(path|circle|ellipse|stop)\b([^>]*?)\/?>/g)].map(
      ([, tag, attributes]) =>
        `${tag} ${[...attributes!.matchAll(/([\w-]+)="([^"]*)"/g)]
          .map(([, name, value]) => `${name}=${name === 'fill' && value!.startsWith('url') ? 'ring' : value}`)
          .sort()
          .join(' ')}`,
    );
  for (const variant of ['full', 'small']) {
    const file = readFileSync(new URL(`../src/assets/brand/cyou-logo-${variant}.svg`, import.meta.url), 'utf8');
    assert.deepEqual(shapes(render({ variant })), shapes(file), variant);
  }
});

test('the favicon has fixed colours, one of them for dark browsers', () => {
  const favicon = readFileSync(new URL('../public/favicon.svg', import.meta.url), 'utf8');
  assert.doesNotMatch(favicon, /var\(/);
  assert.match(favicon, /prefers-color-scheme:dark/);
});
