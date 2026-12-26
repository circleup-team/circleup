import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { RING_SW_PATH } from '../src/features/calls/ringAlerts.ts';
import { BRAND_NAME } from '../src/shared/brand.ts';
import {
  canInstallApp,
  initPwa,
  isStandaloneApp,
  promptInstallApp,
  subscribeInstallAvailability,
} from '../src/shared/pwa/installApp.ts';

test('manifest.webmanifest is valid standalone PWA config and all icons exist', () => {
  const manifest = JSON.parse(readFileSync(new URL('../public/manifest.webmanifest', import.meta.url), 'utf8')) as {
    name: string;
    short_name: string;
    start_url: string;
    scope: string;
    display: string;
    theme_color: string;
    background_color: string;
    icons: { src: string; sizes: string; type: string; purpose?: string }[];
  };

  assert.equal(manifest.name, BRAND_NAME);
  assert.equal(manifest.short_name, BRAND_NAME);
  assert.equal(manifest.start_url, '/');
  assert.equal(manifest.scope, '/');
  assert.equal(manifest.display, 'standalone');
  assert.ok(manifest.theme_color);
  assert.ok(manifest.background_color);
  assert.ok(manifest.icons.some((icon) => icon.sizes === '192x192'));
  assert.ok(manifest.icons.some((icon) => icon.sizes === '512x512' && icon.purpose === 'any'));
  assert.ok(manifest.icons.some((icon) => icon.sizes === '512x512' && icon.purpose === 'maskable'));

  for (const icon of manifest.icons) {
    assert.ok(existsSync(new URL(`../public${icon.src}`, import.meta.url)), `Missing icon: ${icon.src}`);
  }
  assert.ok(existsSync(new URL('../public/apple-touch-icon.png', import.meta.url)));
});

test('index.html includes manifest, apple touch icon, theme-color, and standalone meta tags', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(html, /rel="manifest"\s+href="\/manifest\.webmanifest"/);
  assert.match(html, /rel="apple-touch-icon"[^>]*href="\/apple-touch-icon\.png"/);
  assert.match(html, /name="theme-color"/);
  assert.match(html, /viewport-fit=cover/);
  assert.match(html, /name="apple-mobile-web-app-capable"\s+content="yes"/);
  assert.match(html, /name="mobile-web-app-capable"\s+content="yes"/);
  assert.match(html, new RegExp(`<title>${BRAND_NAME}</title>`));
});

test('initPwa registers existing ring-sw.js and manages beforeinstallprompt lifecycle', async () => {
  const handlers = new Map<string, ((event: Event) => void)[]>();
  const registered: { path: string; options: unknown }[] = [];
  let standalone = false;
  let prompted = 0;

  const prevWindow = (globalThis as Record<string, unknown>).window;
  const prevNav = (globalThis as Record<string, unknown>).navigator;

  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      isSecureContext: true,
      matchMedia: () => ({ matches: standalone }),
      navigator: { standalone: false },
      addEventListener(type: string, fn: (event: Event) => void) {
        const list = handlers.get(type) ?? [];
        list.push(fn);
        handlers.set(type, list);
      },
    },
  });
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      standalone: false,
      serviceWorker: {
        register: async (path: string, options: unknown) => {
          registered.push({ path, options });
          return {};
        },
      },
    },
  });

  try {
    initPwa();
    assert.deepEqual(registered, [{ path: RING_SW_PATH, options: { scope: '/' } }]);
    assert.equal(canInstallApp(), false);
    assert.equal(isStandaloneApp(), false);

    let notifications = 0;
    const unsubscribe = subscribeInstallAvailability(() => {
      notifications += 1;
    });

    let prevented = false;
    const fakeEvent = {
      preventDefault() {
        prevented = true;
      },
      async prompt() {
        prompted += 1;
      },
      userChoice: Promise.resolve({ outcome: 'accepted' as const }),
    } as unknown as Event;

    for (const fn of handlers.get('beforeinstallprompt') ?? []) fn(fakeEvent);
    assert.equal(prevented, true);
    assert.equal(canInstallApp(), true);
    assert.equal(notifications, 1);

    const outcome = await promptInstallApp();
    assert.equal(outcome, 'accepted');
    assert.equal(prompted, 1);
    assert.equal(canInstallApp(), false);

    standalone = true;
    assert.equal(isStandaloneApp(), true);
    unsubscribe();
  } finally {
    if (prevWindow === undefined) delete (globalThis as Record<string, unknown>).window;
    else Object.defineProperty(globalThis, 'window', { configurable: true, value: prevWindow });
    if (prevNav === undefined) delete (globalThis as Record<string, unknown>).navigator;
    else Object.defineProperty(globalThis, 'navigator', { configurable: true, value: prevNav });
  }
});
