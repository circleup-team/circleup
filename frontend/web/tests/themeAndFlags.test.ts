import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';
import { isFlagOn } from '../src/shared/flags/index.ts';
import {
  getAccentTheme,
  getChatWallpaper,
  getInterfaceScale,
  getMessageCornerRadius,
  getMessageFontSize,
  getNameColor,
  getReducedMotion,
  initTheme,
  resetChatWallpaper,
  resolveAccent,
  resolveTheme,
  setAccentTheme,
  setChatWallpaper,
  setInterfaceScale,
  setMessageCornerRadius,
  setMessageFontSize,
  setNameColor,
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
  assert.equal(resolveAccent('sunset'), 'sunset');
  assert.equal(resolveAccent('amber'), 'amber');
  assert.equal(resolveAccent('rose'), 'rose');
  assert.equal(resolveAccent('slate'), 'slate');
  assert.equal(resolveAccent('unknown'), 'ocean');
  assert.equal(resolveAccent(null), 'ocean');
});

test('accent theme, appearance sliders, wallpaper, name color, and reduced motion persist client-side', () => {
  const store = new Map<string, string>();
  const dataset: Record<string, string> = {};
  const cssVars = new Map<string, string>();
  const previousWindow = (globalThis as Record<string, unknown>).window;
  const previousDocument = (globalThis as Record<string, unknown>).document;
  const previousStorage = (globalThis as Record<string, unknown>).localStorage;

  Object.assign(globalThis, {
    window: {
      matchMedia: () => ({ matches: true, addEventListener() {}, removeEventListener() {} }),
    },
    document: {
      documentElement: {
        dataset,
        style: {
          setProperty: (k: string, v: string) => cssVars.set(k, v),
          removeProperty: (k: string) => cssVars.delete(k),
        },
      },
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
    assert.equal(getMessageCornerRadius(), 14, 'nothing saved: the default, not the smallest');
    assert.equal(getMessageFontSize(), 15);
    assert.equal(dataset.reducedMotion, 'true');
    assert.equal(getAccentTheme(), 'emerald');
    assert.equal(getReducedMotion(), true);

    setAccentTheme('coral');
    setReducedMotion(false);
    setThemeMode('dark');
    setMessageCornerRadius(18);
    setMessageFontSize(17);
    setInterfaceScale('comfortable');
    setChatWallpaper({ id: 'starfleet', pattern: false, color: true, blurred: true });
    setNameColor('violet');

    assert.equal(store.get('circleup.accent'), 'coral');
    assert.equal(store.get('circleup.reducedMotion'), 'false');
    assert.equal(dataset.accent, 'coral');
    assert.equal(dataset.reducedMotion, undefined);
    assert.equal(dataset.theme, 'dark');
    assert.equal(dataset.scale, 'comfortable');
    assert.equal(getMessageCornerRadius(), 18);
    assert.equal(getMessageFontSize(), 17);
    assert.equal(getInterfaceScale(), 'comfortable');
    assert.equal(cssVars.get('--msg-radius'), '18px');
    assert.equal(cssVars.get('--msg-font-size'), '17px');
    assert.equal(cssVars.get('--ui-scale'), '1.06');
    assert.equal(cssVars.get('--chat-doodle-opacity'), '0');
    assert.equal(cssVars.get('--chat-wallpaper'), undefined);
    assert.equal(cssVars.get('--chat-wallpaper-mask'), "url('/assets/wallpapers/starfleet.svg')");
    assert.equal(cssVars.get('--chat-doodle-tint'), '#6f95a8');
    assert.equal(cssVars.get('--chat-doodle-tint-end'), '#a05cb8');
    assert.ok(cssVars.get('--chat-doodle-gradient')?.includes('linear-gradient'));
    assert.equal(cssVars.get('--chat-wallpaper-blur'), '0px');
    assert.equal(getNameColor(), 'violet');
    assert.ok(cssVars.get('--profile-accent-color'));

    setChatWallpaper({ id: 'frost', pattern: true, color: true, blurred: true });
    assert.equal(cssVars.get('--chat-doodle-opacity'), '0.52');
    assert.equal(cssVars.get('--chat-wallpaper-blur'), '3px');
    assert.match(cssVars.get('--chat-bg') ?? '', /^#(000000|f2f4f7)$/);
    assert.equal(cssVars.get('--chat-wallpaper'), undefined);

    resetChatWallpaper();
    assert.equal(getChatWallpaper().id, 'doodle-classic');
    assert.equal(cssVars.get('--chat-wallpaper'), undefined);
    assert.equal(cssVars.get('--chat-wallpaper-mask'), undefined);
    assert.equal(cssVars.get('--chat-doodle-gradient'), undefined);
    assert.equal(cssVars.get('--chat-bg'), undefined);
    assert.equal(cssVars.get('--chat-wallpaper-blur'), '0px');
  } finally {
    if (previousWindow === undefined) delete (globalThis as Record<string, unknown>).window;
    else (globalThis as Record<string, unknown>).window = previousWindow;
    if (previousDocument === undefined) delete (globalThis as Record<string, unknown>).document;
    else (globalThis as Record<string, unknown>).document = previousDocument;
    if (previousStorage === undefined) delete (globalThis as Record<string, unknown>).localStorage;
    else (globalThis as Record<string, unknown>).localStorage = previousStorage;
  }
});

test('Appearance has live preview, horizontal theme cards, sub-views, group order, and reduced motion', async () => {
  const vite = await createServer({
    server: { middlewareMode: true, hmr: false },
    appType: 'custom',
    optimizeDeps: { noDiscovery: true },
  });
  try {
    const { AppearanceSettings } = await vite.ssrLoadModule('/src/features/settings/AppearanceSettings.tsx');
    const { ChatThemesSubView, ChatWallpaperSubView, NameColorSubView } = await vite.ssrLoadModule(
      '/src/features/settings/AppearanceSubViews.tsx',
    );
    const html = renderToStaticMarkup(
      React.createElement(AppearanceSettings),
    );

    assert.match(html, /Appearance/);
    assert.match(html, /Vikas/);
    assert.match(html, /Good morning! 👋/);
    assert.match(html, /Do you know what time it is\?/);
    assert.match(html, /9:48 AM/);
    assert.match(html, /It&#x27;s morning in Tokyo|It's morning in Tokyo/);
    assert.match(html, /🏠/);
    assert.match(html, /🐥/);
    assert.match(html, /⛄/);
    assert.match(html, /💎/);
    assert.match(html, /👩‍🏫/);
    assert.match(html, /🌷/);
    assert.match(html, /💜/);
    assert.match(html, /role="radiogroup"/);
    assert.match(html, /System/);
    assert.match(html, /Dark/);
    assert.match(html, /Light/);
    assert.match(html, /Ocean Blue/);
    assert.match(html, /Violet Dusk/);
    assert.match(html, /Emerald Night/);
    assert.match(html, /Sunset Coral/);
    assert.match(html, /Golden Amber/);
    assert.match(html, /Wild Rose/);
    assert.match(html, /Chat Themes/);
    assert.match(html, /Chat Wallpaper/);
    assert.match(html, /Your Name Color/);
    assert.match(html, /Switch to Night Mode/);
    assert.match(html, /Auto-Night Mode/);
    assert.match(html, /Message corners/);
    assert.match(html, /Message text size/);
    assert.match(html, /Interface scale/);
    assert.match(html, /role="switch"/);
    assert.match(html, /Reduced motion/);
    assert.match(html, /Sort groups by/);

    const themesHtml = renderToStaticMarkup(
      React.createElement(ChatThemesSubView, {
        accent: 'ocean',
        msgRadius: 14,
        msgFontSize: 15,
        onBack: () => {},
      }),
    );
    assert.match(themesHtml, /Chat Themes/);
    assert.match(themesHtml, /Message corners/);

    const wallpaperHtml = renderToStaticMarkup(
      React.createElement(ChatWallpaperSubView, {
        dark: true,
        accent: 'ocean',
        msgRadius: 14,
        msgFontSize: 15,
        wallpaper: { id: 'doodle-classic', pattern: true, color: true, blurred: false },
        onBack: () => {},
      }),
    );
    assert.match(wallpaperHtml, /Reset Chat Wallpaper/);
    assert.match(wallpaperHtml, /Frost/);
    assert.match(wallpaperHtml, /Playful Doodles/);
    assert.match(wallpaperHtml, /Starfleet/);
    assert.match(wallpaperHtml, /Calculus/);
    assert.match(wallpaperHtml, /Twilight Art/);
    assert.match(wallpaperHtml, /Alchemy/);
    assert.match(wallpaperHtml, /Arcade/);
    assert.match(wallpaperHtml, /Astro Cat/);
    assert.match(wallpaperHtml, /cu-wallpaper-grid/);

    const nameColorHtml = renderToStaticMarkup(
      React.createElement(NameColorSubView, {
        dark: true,
        nameColor: 'violet',
        onBack: () => {},
      }),
    );
    assert.match(nameColorHtml, /Apply Style/);
    assert.match(nameColorHtml, /Reset Profile Color/);
    assert.match(nameColorHtml, /Profile/);
    assert.match(nameColorHtml, /Name/);
    assert.match(nameColorHtml, /cu-swatch-btn-active/);
  } finally {
    await vite.close();
  }
});

test('chat doodle wallpaper SVG and CSS rules adapt across themes without blocking interaction', () => {
  const svg = readFileSync(new URL('../public/assets/chat-doodle-pattern.svg', import.meta.url), 'utf8');
  const chatCss = readFileSync(new URL('../src/features/chat/chat.css', import.meta.url), 'utf8');
  const groupPageCss = readFileSync(new URL('../src/features/groups/groupPage.css', import.meta.url), 'utf8');
  const themeCss = readFileSync(new URL('../src/theme.css', import.meta.url), 'utf8');
  const settingsCss = readFileSync(new URL('../src/features/settings/settings.css', import.meta.url), 'utf8');

  assert.match(svg, /viewBox="0 0 840 840"/);
  assert.match(svg, /fill="none"/);

  for (const name of ['frost', 'doodles', 'starfleet', 'calculus', 'twilight', 'alchemy', 'arcade', 'astro']) {
    const tileSvg = readFileSync(new URL(`../public/assets/wallpapers/${name}.svg`, import.meta.url), 'utf8');
    assert.match(tileSvg, /viewBox="0 0 840 840"/);
    assert.match(tileSvg, /fill="none"/);
    // Packed full, like the default one: hardly a gap between the drawings.
    assert.ok((tileSvg.match(/<use /g)?.length ?? 0) > 180, name);
    assert.doesNotMatch(tileSvg, /(?:href|src)="(?!#)/);
  }

  // Every colour theme has its own gradient, dark and light.
  assert.equal(themeCss.match(/--chat-doodle-tint:/g)?.length, 16);
  assert.equal(themeCss.match(/--chat-doodle-tint-end:/g)?.length, 16);
  // The default wallpaper: its strength in dark and in light, on black in dark.
  assert.deepEqual([...themeCss.matchAll(/--chat-doodle-opacity: ([\d.]+);/g)].map((m) => m[1]), ['0.52', '0.24']);
  assert.equal(themeCss.match(/--chat-bg: #000000;/g)?.length, 4);
  assert.match(themeCss, /--settings-bg:/);
  assert.match(themeCss, /--settings-row-bg:/);
  assert.match(themeCss, /--accent-primary:/);
  assert.match(themeCss, /\.cu-no-page::before,\s*\.cu-group-main-chat::before\s*\{[^}]*pointer-events:\s*none;[^}]*z-index:\s*0;[^}]*\/assets\/chat-doodle-pattern\.svg/s);
  assert.doesNotMatch(chatCss, /var\(--chat-wallpaper/);
  assert.match(chatCss, /\.cu-chat-composer-box\s*\{[^}]*backdrop-filter:\s*blur\(12px\);/s);
  assert.match(groupPageCss, /\.cu-group-main-chat > \.cu-group-header\s*\{[^}]*backdrop-filter:\s*blur\(12px\);/s);
  assert.match(chatCss, /\.cu-chat-log\s*\{[^}]*z-index:\s*1;[^}]*background:\s*transparent;/s);
  assert.match(chatCss, /\.cu-chat-composer\s*\{[^}]*z-index:\s*2;/s);
  assert.match(chatCss, /\.cu-chat-attach-menu\s*\{[^}]*border-radius:\s*14px;[^}]*cu-attach-in\s+160ms/s);
  assert.match(themeCss, /--surface-elevated:/);
  assert.match(settingsCss, /\.cu-settings-page\.cu-settings-page-wide\s*\{[^}]*max-width:\s*860px;/s);
  assert.match(settingsCss, /\.cu-theme-cards-row\s*\{[^}]*scrollbar-width:\s*none;/s);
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
