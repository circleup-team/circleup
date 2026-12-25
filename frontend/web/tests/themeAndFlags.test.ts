import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';
import { isFlagOn } from '../src/shared/flags/index.ts';
import {
  getAccentTheme,
  getReducedMotion,
  initTheme,
  resolveAccent,
  resolveTheme,
  setAccentTheme,
  setReducedMotion,
  setThemeMode,
} from '../src/shared/theme/theme.ts';

test('system theme follows the device; an explicit choice wins', () => {
  assert.equal(resolveTheme('system', true), 'dark');
  assert.equal(resolveTheme('system', false), 'light');
  assert.equal(resolveTheme('dark', false), 'dark');
  assert.equal(resolveTheme('light', true), 'light');
});

test('accent theme resolves known accents and defaults to ocean', () => {
  assert.equal(resolveAccent('ocean'), 'ocean');
  assert.equal(resolveAccent('violet'), 'violet');
  assert.equal(resolveAccent('emerald'), 'emerald');
  assert.equal(resolveAccent('coral'), 'coral');
  assert.equal(resolveAccent('unknown'), 'ocean');
  assert.equal(resolveAccent(null), 'ocean');
});

test('accent theme and reduced motion persist client-side and update document attributes', () => {
  const store = new Map<string, string>();
  const dataset: Record<string, string> = {};
  const previousWindow = (globalThis as Record<string, unknown>).window;
  const previousDocument = (globalThis as Record<string, unknown>).document;
  const previousStorage = (globalThis as Record<string, unknown>).localStorage;

  Object.assign(globalThis, {
    window: {
      matchMedia: () => ({ matches: true, addEventListener() {}, removeEventListener() {} }),
    },
    document: {
      documentElement: { dataset },
    },
    localStorage: {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => {
        store.set(key, value);
      },
    },
  });

  try {
    store.set('circleup.theme', 'light');
    store.set('circleup.accent', 'emerald');
    store.set('circleup.reducedMotion', 'true');
    initTheme();

    assert.equal(dataset.theme, 'light');
    assert.equal(dataset.accent, 'emerald');
    assert.equal(dataset.reducedMotion, 'true');
    assert.equal(getAccentTheme(), 'emerald');
    assert.equal(getReducedMotion(), true);

    setAccentTheme('coral');
    setReducedMotion(false);
    setThemeMode('dark');

    assert.equal(store.get('circleup.accent'), 'coral');
    assert.equal(store.get('circleup.reducedMotion'), 'false');
    assert.equal(dataset.accent, 'coral');
    assert.equal(dataset.reducedMotion, undefined);
    assert.equal(dataset.theme, 'dark');
  } finally {
    if (previousWindow === undefined) delete (globalThis as Record<string, unknown>).window;
    else (globalThis as Record<string, unknown>).window = previousWindow;
    if (previousDocument === undefined) delete (globalThis as Record<string, unknown>).document;
    else (globalThis as Record<string, unknown>).document = previousDocument;
    if (previousStorage === undefined) delete (globalThis as Record<string, unknown>).localStorage;
    else (globalThis as Record<string, unknown>).localStorage = previousStorage;
  }
});

test('SettingsModal renders theme selector, accent preview cards, and reduced motion switch', async () => {
  const vite = await createServer({
    server: { middlewareMode: true },
    appType: 'custom',
    optimizeDeps: { noDiscovery: true },
  });
  try {
    const { SettingsModal } = await vite.ssrLoadModule('/src/components/layout/SettingsModal.tsx');
    const html = renderToStaticMarkup(
      React.createElement(SettingsModal, {
        open: true,
        onClose: () => {},
        sort: 'recent',
        onSortChange: () => {},
        onNavigate: () => {},
      }),
    );

    assert.match(html, /role="radiogroup"/);
    assert.match(html, /System/);
    assert.match(html, /Dark/);
    assert.match(html, /Light/);
    assert.match(html, /Ocean Blue/);
    assert.match(html, /Violet Dusk/);
    assert.match(html, /Emerald Night/);
    assert.match(html, /Sunset Coral/);
    assert.match(html, /role="switch"/);
    assert.match(html, /Reduced motion/);
  } finally {
    await vite.close();
  }
});

test('chat doodle wallpaper SVG and CSS rules adapt across themes without blocking interaction', () => {
  const svg = readFileSync(new URL('../public/assets/chat-doodle-pattern.svg', import.meta.url), 'utf8');
  const chatCss = readFileSync(new URL('../src/features/chat/chat.css', import.meta.url), 'utf8');
  const themeCss = readFileSync(new URL('../src/theme.css', import.meta.url), 'utf8');

  assert.match(svg, /viewBox="0 0 840 840"/);
  assert.match(svg, /fill="none"/);

  // Every colour theme has its own gradient, dark and light.
  assert.equal(themeCss.match(/--chat-doodle-tint:/g)?.length, 8);
  assert.equal(themeCss.match(/--chat-doodle-tint-end:/g)?.length, 8);
  assert.match(themeCss, /--chat-doodle-opacity:/);
  assert.match(themeCss, /\.cu-no-page::before,\s*\.cu-chat::before\s*\{[^}]*pointer-events:\s*none;[^}]*z-index:\s*0;[^}]*\/assets\/chat-doodle-pattern\.svg/s);
  assert.match(chatCss, /\.cu-chat-log\s*\{[^}]*z-index:\s*1;[^}]*background:\s*transparent;/s);
  assert.match(chatCss, /\.cu-chat-composer\s*\{[^}]*z-index:\s*2;/s);
  assert.match(chatCss, /\.cu-chat-attach-menu\s*\{[^}]*border-radius:\s*14px;[^}]*cu-attach-in\s+160ms/s);
  assert.match(themeCss, /--surface-elevated:/);
});

test('a feature is on only when its flag is exactly true', () => {
  assert.equal(isFlagOn('FEATURE_READ_TICKS', { FEATURE_READ_TICKS: 'true' }), true);
  assert.equal(isFlagOn('FEATURE_READ_TICKS', { FEATURE_READ_TICKS: 'false' }), false);
  assert.equal(isFlagOn('FEATURE_READ_TICKS', {}), false);
});

test('every flag the app knows is in config/feature-flags.env', () => {
  const source = readFileSync(new URL('../src/shared/flags/index.ts', import.meta.url), 'utf8');
  const config = readFileSync(new URL('../../../config/feature-flags.env', import.meta.url), 'utf8');
  const known = [...source.matchAll(/'((?:FEATURE|SOON)_[A-Z_]+)'/g)].map((match) => match[1]);
  assert.ok(known.length >= 17);
  for (const flag of known) assert.match(config, new RegExp(`^${flag}=(true|false)$`, 'm'));
});
