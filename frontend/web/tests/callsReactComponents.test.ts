import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer, type ViteDevServer } from 'vite';
import type { AuthSession, KeyValueStorage } from '../src/shared/auth/index.ts';
import type { ActiveCallDto, CallDto, IncomingCall } from '../src/features/calls/index.ts';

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

const GROUP_ID = '22222222-2222-4222-8222-222222222222';
const CALL_ID = '33333333-3333-4333-8333-333333333333';
const CALLER_ID = '44444444-4444-4444-8444-444444444444';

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

const CALL: CallDto = {
  callId: CALL_ID,
  groupId: GROUP_ID,
  type: 'VIDEO',
  status: 'ACTIVE',
  startedBy: CALLER_ID,
  eventId: null,
  startedAt: '2026-12-22T10:00:00Z',
  endedAt: null,
  endReason: null,
};

const RING: IncomingCall = {
  callId: CALL_ID,
  groupId: GROUP_ID,
  callType: 'VIDEO',
  startedBy: CALLER_ID,
  eventId: null,
  notificationId: 'n-1',
  title: 'Incoming video call',
  message: 'Tap to join the group call',
  receivedAt: Date.now(),
};

let vite: ViteDevServer;

test.before(async () => {
  vite = await createServer({
    server: { middlewareMode: true },
    appType: 'custom',
    optimizeDeps: { noDiscovery: true },
  });
});

test.after(async () => {
  await vite.close();
});

const noop = () => undefined;

test('IncomingCallScreen shows the group, the caller and Accept / Decline', async () => {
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
  assert.match(html, /role="alertdialog"/);
  assert.match(html, /Incoming video call/);
  assert.match(html, /Weekend Trekkers/);
  assert.match(html, /Arjun Mehta is calling the group/);
  assert.match(html, /aria-label="Accept video call"/);
  assert.match(html, /aria-label="Decline call"/);
  assert.match(html, /Not now/);
  assert.match(html, />WT</, 'group initials in the avatar');

  const fallback = renderToStaticMarkup(
    React.createElement(IncomingCallScreen, { call: { ...RING, callType: 'AUDIO' }, onAccept: noop, onDecline: noop }),
  );
  assert.match(fallback, /Incoming audio call/);
  assert.match(fallback, /A group member is calling the group/);
  assert.doesNotMatch(fallback, /Not now/);
});

test('CallButtonView offers audio / video start, or Join when the group has a call', async () => {
  const { CallButtonView } = await vite.ssrLoadModule('/src/features/calls/index.ts');
  const idle = renderToStaticMarkup(React.createElement(CallButtonView, { activeCall: null, onStart: noop, onJoin: noop }));
  assert.match(idle, /aria-label="Start audio call"/);
  assert.match(idle, /aria-label="Start video call"/);
  assert.doesNotMatch(idle, /Join call/);

  const ringing: ActiveCallDto = { ...CALL, status: 'RINGING', participantIds: [CALLER_ID] };
  const ringingHtml = renderToStaticMarkup(React.createElement(CallButtonView, { activeCall: ringing, onStart: noop, onJoin: noop }));
  assert.match(ringingHtml, /Video call ringing/);
  assert.match(ringingHtml, /Join call/);

  const live: ActiveCallDto = { ...CALL, type: 'AUDIO', participantIds: [CALLER_ID, SESSION.user.id] };
  const liveHtml = renderToStaticMarkup(React.createElement(CallButtonView, { activeCall: live, onStart: noop, onJoin: noop }));
  assert.match(liveHtml, /Audio call · 2 in call/);

  const starting = renderToStaticMarkup(
    React.createElement(CallButtonView, { activeCall: null, starting: 'VIDEO', onStart: noop, onJoin: noop }),
  );
  assert.equal((starting.match(/disabled=""/g) ?? []).length, 2, 'both start buttons disabled while starting');
});

test('CallPreJoinView shows the camera toggle only for video calls', async () => {
  const { CallPreJoinView } = await vite.ssrLoadModule('/src/features/calls/index.ts');
  const props = {
    groupName: 'Weekend Trekkers',
    micOn: true,
    cameraOn: false,
    onToggleMic: noop,
    onToggleCamera: noop,
    onJoin: noop,
    onBack: noop,
  };
  const video = renderToStaticMarkup(
    React.createElement(CallPreJoinView, {
      ...props,
      details: { call: CALL, participants: [{ userId: CALLER_ID, joinedAt: CALL.startedAt, muted: false, videoOn: true }] },
    }),
  );
  assert.match(video, /Video call · 1 person in the call/);
  assert.match(video, /Microphone on/);
  assert.match(video, /Camera off/);
  assert.match(video, /aria-pressed="false"/);
  assert.match(video, /Join call/);

  const audio = renderToStaticMarkup(
    React.createElement(CallPreJoinView, {
      ...props,
      details: { call: { ...CALL, type: 'AUDIO', status: 'RINGING' }, participants: [] },
    }),
  );
  assert.match(audio, /Audio call · 0 people in the call/);
  assert.match(audio, /Ringing/);
  assert.doesNotMatch(audio, /Camera/);
});

test('CallEndedView explains why the call ended and offers Rejoin after leaving', async () => {
  const { CallEndedView } = await vite.ssrLoadModule('/src/features/calls/index.ts');
  const ended = renderToStaticMarkup(
    React.createElement(CallEndedView, {
      call: { ...CALL, status: 'ENDED', endedAt: '2026-12-22T10:01:05Z', endReason: 'NO_ANSWER' },
      groupName: 'Weekend Trekkers',
      onBack: noop,
      onRejoin: noop,
    }),
  );
  assert.match(ended, /Call ended/);
  assert.match(ended, /Nobody answered the call\. Duration 1:05\./);
  assert.match(ended, /Back to group/);
  assert.doesNotMatch(ended, /Rejoin/, 'no rejoin once the call is over');

  const left = renderToStaticMarkup(
    React.createElement(CallEndedView, { call: CALL, groupName: 'Weekend Trekkers', left: true, onBack: noop, onRejoin: noop }),
  );
  assert.match(left, /You left the call/);
  assert.match(left, /still going for the others/);
  assert.match(left, /Rejoin/);
});

test('CallsProvider puts the incoming-call screen over the app for a signed-in user', async () => {
  const { AuthClient, AuthProvider } = await vite.ssrLoadModule('/src/shared/auth/index.ts');
  const { ToastProvider } = await vite.ssrLoadModule('/src/components/ui/index.ts');
  const { CallsProvider } = await vite.ssrLoadModule('/src/features/calls/index.ts');

  const render = (session: AuthSession | null) =>
    renderToStaticMarkup(
      React.createElement(
        ToastProvider,
        null,
        React.createElement(
          AuthProvider,
          { client: new AuthClient({ storage: new MemoryStorage() }), initialSession: session },
          React.createElement(
            CallsProvider,
            { onNavigate: noop, enableSocket: false, initialIncomingCall: RING },
            React.createElement('main', null, 'PAGE_CONTENT'),
          ),
        ),
      ),
    );

  const signedIn = render(SESSION);
  assert.match(signedIn, /PAGE_CONTENT/);
  assert.match(signedIn, /role="alertdialog"/);
  assert.match(signedIn, /data-call-id="33333333-3333-4333-8333-333333333333"/);

  const signedOut = render(null);
  assert.match(signedOut, /PAGE_CONTENT/);
  assert.doesNotMatch(signedOut, /alertdialog/);
});

test('CallButton renders nothing outside a CallsProvider so group pages still render alone', async () => {
  const { CallButton } = await vite.ssrLoadModule('/src/features/calls/index.ts');
  assert.equal(renderToStaticMarkup(React.createElement(CallButton, { groupId: GROUP_ID })), '');
});

test('call routes: /calls lists groups, /calls/:callId opens the call screen', async () => {
  const { matchRoute, NAV_ITEMS } = await vite.ssrLoadModule('/src/app/routes.tsx');
  const home = matchRoute('/calls');
  assert.equal(home?.route.id, 'calls');
  assert.equal(home?.route.requiresAuth, true);

  const detail = matchRoute(`/calls/${CALL_ID}`);
  assert.equal(detail?.route.id, 'calls-detail');
  assert.deepEqual(detail?.params, { callId: CALL_ID });
  assert.equal(detail?.route.requiresAuth, true);
  assert.equal(detail?.route.showInNav, false);

  assert.ok(NAV_ITEMS.some((item: { path: string }) => item.path === '/calls'));
  assert.equal(matchRoute(`/calls/${CALL_ID}/extra`), undefined);
});
