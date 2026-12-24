import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer, loadConfigFromFile, type ViteDevServer } from 'vite';
import type { AuthSession, KeyValueStorage } from '../src/shared/auth/index.ts';
import type { IncomingCall, RingAlertPermission, SystemNotifier } from '../src/features/calls/index.ts';

class MemoryStorage implements KeyValueStorage {
  private readonly store = new Map<string, string>();
  getItem(key: string): string | null {
    return this.store.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.store.set(key, value);
  }
  removeItem(key: string): void {
    this.store.delete(key);
  }
}

const SESSION: AuthSession = {
  accessToken: 'header.payload.sig',
  refreshToken: 'mock-refresh-token-001',
  tokenType: 'Bearer',
  expiresAtMs: Date.UTC(2030, 0, 1),
  user: {
    id: '11111111-1111-4111-8111-111111111111',
    name: 'Riya Patel',
    email: 'riya@example.com',
    phone: '+919876543210',
    region: 'in-south',
    orgId: null,
    role: 'USER',
    status: 'ACTIVE',
    avatarUrl: null,
    createdAt: '2026-12-20T10:00:00Z',
  },
};

const RING: IncomingCall = {
  callId: '33333333-3333-4333-8333-333333333333',
  groupId: '22222222-2222-4222-8222-222222222222',
  callType: 'VIDEO',
  startedBy: '44444444-4444-4444-8444-444444444444',
  eventId: null,
  notificationId: 'n-1',
  title: 'Incoming video call',
  message: 'Tap to join the group call',
  receivedAt: Date.now(),
};

const noop = () => undefined;

function fakeNotifier(permission: RingAlertPermission): SystemNotifier {
  return {
    permission: () => permission,
    requestPermission: async () => permission,
    show: async () => true,
    close: async () => undefined,
    onAction: () => noop,
    onOpenPath: () => noop,
  };
}

const silentRingtone = { start: noop, stop: noop, unlock: noop };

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

test('IncomingCallScreen: caller info and a footer of Decline / Accept with icons, for the phone layout', async () => {
  const { IncomingCallScreen } = await vite.ssrLoadModule('/src/features/calls/index.ts');
  const html = renderToStaticMarkup(
    React.createElement(IncomingCallScreen, {
      call: RING,
      groupName: 'Weekend Trekkers',
      callerName: 'Arjun Mehta',
      onAccept: noop,
      onDecline: noop,
      onDismiss: noop,
    }),
  );
  const info = html.indexOf('cu-call-incoming-info');
  const footer = html.indexOf('cu-call-incoming-footer');
  assert.ok(info > 0 && footer > info, 'info first, buttons last');
  assert.ok(html.indexOf('Weekend Trekkers') > info && html.indexOf('Weekend Trekkers') < footer);
  assert.ok(html.indexOf('aria-label="Decline call"') > footer);
  assert.ok(html.indexOf('aria-label="Accept video call"') > footer);
  assert.equal((html.match(/cu-call-action-icon/g) ?? []).length, 2);
  assert.match(html, /<svg[^>]*focusable="false"/);
});

test('RingAlertsPrompt asks to turn call alerts on, or not now', async () => {
  const { RingAlertsPrompt } = await vite.ssrLoadModule('/src/features/calls/index.ts');
  const html = renderToStaticMarkup(React.createElement(RingAlertsPrompt, { onEnable: noop, onDismiss: noop }));
  assert.match(html, /aria-label="Call alerts"/);
  assert.match(html, /Hear group calls in the background/);
  assert.match(html, /Turn on/);
  assert.match(html, /Not now/);
});

test('RingAlertsSettingsView shows the right action for each permission', async () => {
  const { RingAlertsSettingsView } = await vite.ssrLoadModule('/src/features/calls/index.ts');
  const render = (permission: RingAlertPermission, extra: Record<string, unknown> = {}) =>
    renderToStaticMarkup(
      React.createElement(RingAlertsSettingsView, {
        permission,
        soundOn: true,
        onEnable: noop,
        onToggleSound: noop,
        onTest: noop,
        ...extra,
      }),
    );

  const off = render('default');
  assert.match(off, /Notifications off/);
  assert.match(off, /Turn on notifications/);
  assert.doesNotMatch(off, /Send a test alert/);
  assert.match(off, /Ringtone on/);
  assert.match(off, /aria-pressed="true"/);

  const on = render('granted', { soundOn: false, testResult: 'sent' });
  assert.match(on, /Notifications on/);
  assert.match(on, /Send a test alert/);
  assert.doesNotMatch(on, /Turn on notifications/);
  assert.match(on, /Ringtone off/);
  assert.match(on, /Test alert sent/);

  const blocked = render('denied', { testResult: 'failed' });
  assert.match(blocked, /Blocked/);
  assert.match(blocked, /browser settings/);
  assert.doesNotMatch(blocked, /Turn on notifications|Send a test alert/);

  assert.match(render('unsupported'), /Not available/);
});

test('CallsProvider shows the alerts prompt to signed-in users who have not decided yet', async () => {
  const { AuthClient, AuthProvider } = await vite.ssrLoadModule('/src/shared/auth/index.ts');
  const { ToastProvider } = await vite.ssrLoadModule('/src/components/ui/index.ts');
  const { CallsProvider } = await vite.ssrLoadModule('/src/features/calls/index.ts');

  const render = (session: AuthSession | null, permission: RingAlertPermission, ring: IncomingCall | null = null) =>
    renderToStaticMarkup(
      React.createElement(
        ToastProvider,
        null,
        React.createElement(
          AuthProvider,
          { client: new AuthClient({ storage: new MemoryStorage() }), initialSession: session },
          React.createElement(
            CallsProvider,
            {
              onNavigate: noop,
              enableSocket: false,
              initialIncomingCall: ring,
              notifier: fakeNotifier(permission),
              ringtone: silentRingtone,
            },
            React.createElement('main', null, 'PAGE_CONTENT'),
          ),
        ),
      ),
    );

  assert.match(render(SESSION, 'default'), /Hear group calls in the background/);
  assert.doesNotMatch(render(SESSION, 'granted'), /Hear group calls/, 'already on');
  assert.doesNotMatch(render(SESSION, 'denied'), /Hear group calls/, 'already decided');
  assert.doesNotMatch(render(SESSION, 'unsupported'), /Hear group calls/, 'cannot be turned on');
  assert.doesNotMatch(render(null, 'default'), /Hear group calls/, 'signed out');

  const ringing = render(SESSION, 'default', RING);
  assert.match(ringing, /role="alertdialog"/);
  assert.doesNotMatch(ringing, /Hear group calls/, 'not over a ring');
});

test('responsive CSS: full-screen ring, call room sized to the phone screen, events reflow', () => {
  const calls = readFileSync(new URL('../src/features/calls/calls.css', import.meta.url), 'utf8');
  const events = readFileSync(new URL('../src/features/events/events.css', import.meta.url), 'utf8');

  const phone = (css: string) => {
    const start = css.indexOf('@media (max-width: 640px)');
    assert.ok(start >= 0, 'has a phone breakpoint');
    return css.slice(start);
  };

  const callsPhone = phone(calls);
  assert.match(callsPhone, /\.cu-call-incoming \{[^}]*min-height: 100dvh/);
  assert.match(callsPhone, /\.cu-call-incoming \{[^}]*safe-area-inset-bottom/);
  // Doubled class so LiveKit's later `.lk-room-container { height: 100% }` does not win.
  assert.match(callsPhone, /\.cu-call-room\.lk-room-container \{[^}]*height: calc\(100dvh - var\(--shell-header-height\)/);
  // The grid is pinned to the stage; LiveKit sizes rows from its measured height.
  assert.match(calls, /\.cu-call-grid \{[^}]*position: absolute;[^}]*inset: 0/);
  // The video is pinned to its tile too: as a grid item, Safari on iPhone pushed a portrait camera
  // below the tile and showed only a strip of it.
  assert.match(calls, /\.cu-call-video \{[^}]*position: absolute;[^}]*inset: 0;[^}]*object-fit: cover/);
  assert.match(calls, /\.cu-call-video\[data-lk-orientation='portrait'\],\s*\.cu-call-video\[data-lk-source='screen_share'\] \{[^}]*object-fit: contain/);
  assert.match(callsPhone, /\.cu-call-controls \.lk-button \{[^}]*min-height: 48px/);
  assert.match(calls, /@media \(max-height: 500px\) and \(orientation: landscape\)/);

  const eventsPhone = phone(events);
  assert.match(eventsPhone, /\.cu-events-stack \.cu-card-actions \{[^}]*flex-wrap: wrap/);
  assert.match(eventsPhone, /\.cu-event-rsvp-buttons \{[^}]*grid-template-columns: repeat\(3/);
  assert.match(eventsPhone, /\.cu-event-join-now \{[^}]*safe-area-inset-bottom/);
  assert.match(eventsPhone, /\.cu-event-reminder-form \{[^}]*flex-direction: column/);
});

test('ring service worker is served from the site root and only handles notification clicks', () => {
  const sw = readFileSync(new URL('../public/ring-sw.js', import.meta.url), 'utf8');
  assert.match(sw, /addEventListener\('notificationclick'/);
  assert.match(sw, /circleup:ring-action/);
  assert.match(sw, /circleup:open-path/);
  assert.doesNotMatch(sw, /addEventListener\('fetch'/, 'never intercepts page loads');
});

test('dev:lan serves HTTPS on the LAN and proxies the gateway and LiveKit with a gateway origin', async () => {
  const loaded = await loadConfigFromFile({ command: 'serve', mode: 'lan' }, 'vite.config.ts');
  assert.ok(loaded);
  const server = loaded.config.server!;
  assert.equal(server.host, true);
  const plugins = (loaded.config.plugins ?? []).flat() as { name?: string }[];
  assert.ok(plugins.some((p) => p?.name === 'vite:basic-ssl'), 'self-signed HTTPS');

  const proxy = server.proxy as Record<string, { target: string; ws?: boolean; secure?: boolean; rewrite?: (p: string) => string }>;
  assert.equal(proxy['/api'].target, 'https://localhost:9443');
  assert.equal(proxy['/api'].secure, false);
  assert.equal(proxy['/ws/'].ws, true);
  assert.equal(proxy['/circleup-media/'].target, 'https://localhost:9443');
  assert.equal(proxy['/livekit'].target, 'http://localhost:7880');
  assert.equal(proxy['/livekit'].ws, true);
  assert.equal(proxy['/livekit'].rewrite?.('/livekit/rtc/v1'), '/rtc/v1');

  const plain = await loadConfigFromFile({ command: 'serve', mode: 'development' }, 'vite.config.ts');
  assert.equal(plain?.config.server?.host, undefined, 'plain dev stays on localhost');
  const plainPlugins = (plain?.config.plugins ?? []).flat() as { name?: string }[];
  assert.ok(!plainPlugins.some((p) => p?.name === 'vite:basic-ssl'));

  const lanEnv = readFileSync(new URL('../.env.lan', import.meta.url), 'utf8');
  assert.match(lanEnv, /^VITE_API_BASE_URL=\/api\/v1$/m);
  assert.match(lanEnv, /^VITE_LIVEKIT_URL=\/livekit$/m);
});
