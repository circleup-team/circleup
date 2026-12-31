import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer, type ViteDevServer } from 'vite';
import { isFlagOn } from '../src/shared/flags/index.ts';
import type { AuthSession, KeyValueStorage } from '../src/shared/auth/index.ts';
import type { CallDto, IncomingCall } from '../src/features/calls/index.ts';
import {
  buildKeepaliveLeaveRequest,
  CallExitGuard,
  clampPipPosition,
  cornerPosition,
  deriveCallStatus,
  formatBusyMissedCallMessage,
  isBusyForIncomingCall,
  isInActiveCall,
  minimisedEndAction,
  nearestPipCorner,
  pipAwayTransform,
  pipInsetsForViewport,
  pipSizeForViewport,
  resolveCallBackTarget,
  shouldAutoMinimise,
  shouldEndOnLogout,
} from '../src/features/calls/callSessionLogic.ts';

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

const CALL_ID = '33333333-3333-4333-8333-333333333333';
const GROUP_ID = '22222222-2222-4222-8222-222222222222';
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

const noop = () => undefined;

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

test('FEATURE_PERSISTENT_CALL is declared and enabled by default in config/feature-flags.env', () => {
  const config = readFileSync(new URL('../../../config/feature-flags.env', import.meta.url), 'utf8');
  assert.match(config, /^FEATURE_PERSISTENT_CALL=true$/m);
  assert.equal(isFlagOn('FEATURE_PERSISTENT_CALL', { FEATURE_PERSISTENT_CALL: 'true' }), true);
  assert.equal(isFlagOn('FEATURE_PERSISTENT_CALL', { FEATURE_PERSISTENT_CALL: 'false' }), false);
});

test('auto-minimise triggers only when navigating to another route from full view', () => {
  assert.equal(
    shouldAutoMinimise({
      prevPath: `/calls/${CALL_ID}`,
      nextPath: '/settings',
      activeCallId: CALL_ID,
      viewMode: 'full',
    }),
    true,
  );
  assert.equal(
    shouldAutoMinimise({
      prevPath: '/groups/g1/chat',
      nextPath: '/chats/c2',
      activeCallId: CALL_ID,
      viewMode: 'full',
    }),
    true,
  );
  assert.equal(
    shouldAutoMinimise({
      prevPath: '/settings',
      nextPath: '/settings',
      activeCallId: CALL_ID,
      viewMode: 'full',
    }),
    false,
  );
  assert.equal(
    shouldAutoMinimise({
      prevPath: '/settings',
      nextPath: `/calls/${CALL_ID}`,
      activeCallId: CALL_ID,
      viewMode: 'full',
    }),
    false,
  );
  assert.equal(
    shouldAutoMinimise({
      prevPath: '/settings',
      nextPath: '/groups',
      activeCallId: CALL_ID,
      viewMode: 'minimised',
    }),
    false,
  );
  assert.equal(
    shouldAutoMinimise({
      prevPath: '/settings',
      nextPath: '/groups',
      activeCallId: null,
      viewMode: 'full',
    }),
    false,
  );
});

test('minimised End action ends 1:1 direct calls for both and leaves group calls', () => {
  assert.equal(minimisedEndAction('DIRECT'), 'end');
  assert.equal(minimisedEndAction('GROUP'), 'leave');
});

test('CallExitGuard guarantees leave/end executes at most once per call', () => {
  const guard = new CallExitGuard();
  let leaveCalls = 0;
  const leaveOnce = () => {
    if (guard.claim(CALL_ID)) leaveCalls += 1;
  };
  leaveOnce();
  leaveOnce();
  leaveOnce();
  assert.equal(leaveCalls, 1);
  assert.equal(guard.has(CALL_ID), true);

  guard.reset(CALL_ID);
  assert.equal(guard.has(CALL_ID), false);
  leaveOnce();
  assert.equal(leaveCalls, 2);
});

test('keepalive leave request uses POST with keepalive and Bearer header (not sendBeacon)', () => {
  const req = buildKeepaliveLeaveRequest('https://localhost:9443/api/v1', CALL_ID, 'tok-123');
  assert.ok(req);
  assert.equal(req.url, `https://localhost:9443/api/v1/calls/${CALL_ID}/leave`);
  assert.equal(req.init.method, 'POST');
  assert.equal(req.init.keepalive, true);
  assert.equal((req.init.headers as Record<string, string>).Authorization, 'Bearer tok-123');

  const endReq = buildKeepaliveLeaveRequest('https://localhost:9443', CALL_ID, 'tok-123', 'end');
  assert.equal(endReq?.url, `https://localhost:9443/api/v1/calls/${CALL_ID}/end`);
  assert.equal(buildKeepaliveLeaveRequest('https://localhost:9443/api/v1', CALL_ID, null), null);
});

test('logout cleanup fires only when auth drops during an active call', () => {
  assert.equal(shouldEndOnLogout(true, false, CALL_ID), true);
  assert.equal(shouldEndOnLogout(true, false, null), false);
  assert.equal(shouldEndOnLogout(true, true, CALL_ID), false);
  assert.equal(shouldEndOnLogout(false, false, CALL_ID), false);
});

test('deriveCallStatus and isInActiveCall map lifecycle states cleanly', () => {
  assert.equal(
    deriveCallStatus({ hasSession: false, connectionStatus: 'disconnected', hasIncoming: false, hasEnded: false }),
    'idle',
  );
  assert.equal(
    deriveCallStatus({ hasSession: false, connectionStatus: 'disconnected', hasIncoming: true, hasEnded: false }),
    'ringing-in',
  );
  assert.equal(
    deriveCallStatus({
      hasSession: true,
      sessionCallStatus: 'RINGING',
      connectionStatus: 'connected',
      hasIncoming: false,
      hasEnded: false,
    }),
    'ringing-out',
  );
  assert.equal(
    deriveCallStatus({
      hasSession: true,
      sessionCallStatus: 'ACTIVE',
      connectionStatus: 'connecting',
      hasIncoming: false,
      hasEnded: false,
    }),
    'connecting',
  );
  assert.equal(
    deriveCallStatus({
      hasSession: true,
      sessionCallStatus: 'ACTIVE',
      connectionStatus: 'reconnecting',
      hasIncoming: false,
      hasEnded: false,
    }),
    'active',
  );
  assert.equal(
    deriveCallStatus({ hasSession: false, connectionStatus: 'disconnected', hasIncoming: false, hasEnded: true }),
    'ended',
  );
  assert.equal(isInActiveCall('active'), true);
  assert.equal(isInActiveCall('connecting'), true);
  assert.equal(isInActiveCall('ringing-out'), true);
  assert.equal(isInActiveCall('idle'), false);
  assert.equal(isInActiveCall('ringing-in'), false);
  assert.equal(isInActiveCall('ended'), false);
});

test('resolveCallBackTarget returns group, direct chat, or calls list', () => {
  assert.deepEqual(resolveCallBackTarget({ groupId: GROUP_ID, conversationId: null }), {
    backUrl: `/groups/${GROUP_ID}`,
    backLabel: 'Back to group',
  });
  assert.deepEqual(resolveCallBackTarget({ groupId: null, conversationId: 'conv-1' }), {
    backUrl: '/chats/conv-1',
    backLabel: 'Back to chat',
  });
  assert.deepEqual(resolveCallBackTarget({ groupId: null, conversationId: null }), {
    backUrl: '/calls',
    backLabel: 'Back to calls',
  });
});

test('PiP geometry sizes, clamps above mobile chat composer, and snaps to nearest corner', () => {
  const phone = { width: 390, height: 844 };
  const phoneSize = pipSizeForViewport(phone.width);
  const phoneInsets = pipInsetsForViewport(phone.width);
  assert.deepEqual(phoneSize, { width: 160, height: 220 });
  assert.ok(phoneInsets.bottom >= 88, 'clears the mobile chat composer and send button');

  const bottomRight = cornerPosition('bottom-right', phoneSize, phone, phoneInsets);
  assert.ok(bottomRight.y + phoneSize.height <= phone.height - phoneInsets.bottom);

  const narrowPhoneSize = pipSizeForViewport(360);
  assert.ok(narrowPhoneSize.width <= 160 && narrowPhoneSize.width >= 120);

  const desktop = { width: 1280, height: 800 };
  const desktopSize = pipSizeForViewport(desktop.width);
  const desktopInsets = pipInsetsForViewport(desktop.width);
  assert.deepEqual(desktopSize, { width: 240, height: 160 });
  assert.ok(desktopInsets.bottom >= 88, 'clears the send button on a computer too');

  const clamped = clampPipPosition({ x: -50, y: 2000 }, desktopSize, desktop, desktopInsets);
  assert.equal(clamped.x, desktopInsets.left);
  assert.equal(clamped.y, desktop.height - desktopSize.height - desktopInsets.bottom);

  assert.equal(nearestPipCorner({ x: 20, y: 20 }, desktopSize, desktop, desktopInsets), 'top-left');
  assert.equal(nearestPipCorner({ x: 1000, y: 20 }, desktopSize, desktop, desktopInsets), 'top-right');
  assert.equal(nearestPipCorner({ x: 20, y: 600 }, desktopSize, desktop, desktopInsets), 'bottom-left');
  assert.equal(nearestPipCorner({ x: 1000, y: 600 }, desktopSize, desktop, desktopInsets), 'bottom-right');
});

test('MinimisedAudioBarView shows call label, timer, reconnecting state, and accessible controls', async () => {
  const { MinimisedAudioBarView } = await vite.ssrLoadModule('/src/features/calls/MinimisedCallView.tsx');
  const html = renderToStaticMarkup(
    React.createElement(MinimisedAudioBarView, {
      callId: CALL_ID,
      groupName: 'Weekend Trekkers',
      elapsedMs: 192_000,
      micOn: true,
      isDirect: false,
      onMaximise: noop,
      onToggleMic: noop,
      onEnd: noop,
    }),
  );
  assert.match(html, /In call - Weekend Trekkers - /);
  assert.match(html, /3:12/);
  assert.match(html, /aria-label="Return to audio call with Weekend Trekkers"/);
  assert.match(html, /aria-label="Mute microphone"/);
  assert.match(html, /aria-label="Leave call"/);

  const reconnecting = renderToStaticMarkup(
    React.createElement(MinimisedAudioBarView, {
      callId: CALL_ID,
      groupName: 'Arjun',
      elapsedMs: 15_000,
      micOn: false,
      reconnecting: true,
      isDirect: true,
      onMaximise: noop,
      onToggleMic: noop,
      onEnd: noop,
    }),
  );
  assert.match(reconnecting, /Reconnecting…/);
  assert.match(reconnecting, /aria-label="Unmute microphone"/);
  assert.match(reconnecting, /aria-pressed="true"/);
  assert.match(reconnecting, /aria-label="End call"/);
});

test('MinimisedVideoWindowView renders active speaker, reconnecting pill, mute and end controls', async () => {
  const { MinimisedVideoWindowView } = await vite.ssrLoadModule('/src/features/calls/MinimisedCallView.tsx');
  const html = renderToStaticMarkup(
    React.createElement(MinimisedVideoWindowView, {
      callId: CALL_ID,
      groupName: 'Weekend Trekkers',
      speakerName: 'Arjun Mehta',
      micOn: true,
      reconnecting: true,
      isDirect: true,
      onMaximise: noop,
      onToggleMic: noop,
      onEnd: noop,
    }),
  );
  assert.match(html, /Arjun Mehta/);
  assert.match(html, /Reconnecting…/);
  assert.match(html, /aria-label="Return to video call with Weekend Trekkers"/);
  assert.match(html, /aria-label="Full screen"/);
  assert.match(html, /aria-label="Mute microphone"/);
  assert.match(html, /aria-label="End call"/);
  assert.match(html, />AM</);
});

test('minimising and maximising keep both views, and their videos, mounted', async () => {
  const { default: PersistentCallHost } = await vite.ssrLoadModule('/src/features/calls/PersistentCallHost.tsx');
  const { ToastProvider } = await vite.ssrLoadModule('/src/components/ui/index.ts');
  const render = (viewMode: 'full' | 'minimised', callType: 'VIDEO' | 'AUDIO') =>
    renderToStaticMarkup(
      React.createElement(
        ToastProvider,
        null,
        React.createElement(PersistentCallHost, {
          session: {
            callId: CALL_ID,
            join: {
              call: { callId: CALL_ID, type: callType, status: 'ACTIVE', startedAt: '2026-12-31T10:00:00Z' },
              participant: { muted: false, videoOn: true },
              token: 't',
              url: 'ws://localhost:7880',
            },
            callType,
            callScope: 'GROUP',
            groupId: GROUP_ID,
            conversationId: null,
            peerId: null,
            groupName: 'Weekend Trekkers',
            memberIds: [],
            names: new Map(),
            canEnd: true,
            deviceProblems: {},
            backUrl: '/groups',
            backLabel: 'Back to group',
            startedAtMs: 0,
          },
          selfId: SESSION.user.id,
          viewMode,
          busy: false,
          elapsedMs: 0,
          client: {},
          controlsRef: { current: null },
          onSnapshot: noop,
          onDisconnected: noop,
          onMediaChange: noop,
          onDeviceError: noop,
          onRingError: noop,
          onMinimise: noop,
          onMaximise: noop,
          onLeave: noop,
          onEnd: noop,
          onEndFromMinimised: noop,
        }),
      ),
    );
  // The same elements in both modes; only which one is out of reach changes.
  const tags = (html: string) => (html.match(/<[a-z0-9]+/g) ?? []).join('');
  for (const [type, small] of [['VIDEO', 'cu-call-pip'], ['AUDIO', 'cu-call-bar']] as const) {
    const full = render('full', type);
    const minimised = render('minimised', type);
    assert.equal(tags(full), tags(minimised));
    assert.match(full, /class="cu-call-overlay"(?![^>]*inert)/);
    assert.match(full, new RegExp(`class="${small} is-away"[^>]*inert`));
    assert.match(minimised, /class="cu-call-overlay is-away"[^>]*inert/);
    assert.match(minimised, new RegExp(`class="${small}"(?![^>]*inert)`));
  }
});

test('the full view shrinks onto the resting place of the small window', () => {
  const viewport = { width: 1200, height: 800 };
  assert.equal(
    pipAwayTransform({ x: 940, y: 548 }, { width: 240, height: 160 }, viewport),
    'translate(940px, 548px) scale(0.2000, 0.2000)',
  );
});

test('call ended and left show an icon, not a character', async () => {
  const { CallEndedView } = await vite.ssrLoadModule('/src/features/calls/CallPage.tsx');
  for (const left of [false, true]) {
    const html = renderToStaticMarkup(
      React.createElement(CallEndedView, { call: null, groupName: 'Weekend Trekkers', left, onBack: noop }),
    );
    assert.match(html, /cu-empty-icon[^>]*><svg/);
    assert.doesNotMatch(html, /[■↩]/);
  }
});

test('CallsProvider renders incoming call screen over any route in persistent mode', async () => {
  const { AuthClient, AuthProvider } = await vite.ssrLoadModule('/src/shared/auth/index.ts');
  const { ToastProvider } = await vite.ssrLoadModule('/src/components/ui/index.ts');
  const { CallsProvider } = await vite.ssrLoadModule('/src/features/calls/index.ts');

  const html = renderToStaticMarkup(
    React.createElement(
      ToastProvider,
      null,
      React.createElement(
        AuthProvider,
        { client: new AuthClient({ storage: new MemoryStorage() }), initialSession: SESSION },
        React.createElement(
          CallsProvider,
          { onNavigate: noop, currentPath: '/settings', enableSocket: false, persistentCalls: true, initialIncomingCall: RING },
          React.createElement('main', null, 'SETTINGS_PAGE'),
        ),
      ),
    ),
  );
  assert.match(html, /SETTINGS_PAGE/);
  assert.match(html, /role="alertdialog"/);
});

test('CallsProvider keeps livekit-client and call overlay out of its static imports (lazy chunk)', () => {
  const providerSrc = readFileSync(new URL('../src/features/calls/CallsProvider.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(providerSrc, /^import\s.*from\s+['"](?:livekit-client|@livekit\/components-react|@livekit\/components-styles)['"]/m);
  assert.doesNotMatch(providerSrc, /^import\s.*from\s+['"]\.\/(?:CallOverlay|MinimisedCallView|PersistentCallHost)\.tsx['"]/m);
  assert.match(providerSrc, /lazy\(\(\)\s*=>\s*import\('\.\/PersistentCallHost\.tsx'\)\)/);
});

test('CallPage does not leaveCall on unmount when FEATURE_PERSISTENT_CALL is enabled', () => {
  const callPageSrc = readFileSync(new URL('../src/features/calls/CallPage.tsx', import.meta.url), 'utf8');
  assert.match(callPageSrc, /if \(persistentCalls\) return undefined;\s*const leaveOnPageHide/);
});

test('calls.css defines overlay, audio bar, phone/desktop PiP, safe areas, and reduced motion', () => {
  const callsCss = readFileSync(new URL('../src/features/calls/calls.css', import.meta.url), 'utf8');
  const appLayoutCss = readFileSync(new URL('../src/components/layout/AppLayout.css', import.meta.url), 'utf8');
  assert.match(callsCss, /\.cu-call-overlay\s*\{[^}]*position:\s*fixed;[^}]*inset:\s*0;[^}]*z-index:\s*1200/s);
  assert.match(callsCss, /\.cu-call-bar\s*\{[^}]*position:\s*fixed;[^}]*top:\s*0;[^}]*z-index:\s*1050/s);
  assert.match(callsCss, /\.cu-call-pip\s*\{[^}]*width:\s*240px;[^}]*height:\s*160px/s);
  assert.match(callsCss, /\.cu-call-pip\s*\{[^}]*width:\s*160px;[^}]*height:\s*220px/s);
  assert.match(callsCss, /data-reduced-motion='true'/);
  assert.match(callsCss, /\.cu-call-mini-btn\s*\{[^}]*width:\s*44px;[^}]*height:\s*44px/s);
  assert.doesNotMatch(callsCss, /gradient/);
  assert.match(appLayoutCss, /--call-bar-height/);
  // Unused type import guard check kept clean.
  const sample: CallDto | null = null;
  assert.equal(sample, null);
});

/* ---------- Phase 2: useCallEntry "Return to call" & busy auto-decline ---------- */

test('busy detection and missed-call message formatting handle direct, group, and fallback names', () => {
  assert.equal(isBusyForIncomingCall(CALL_ID, 'other-call'), true);
  assert.equal(isBusyForIncomingCall(CALL_ID, CALL_ID), false);
  assert.equal(isBusyForIncomingCall(null, 'other-call'), false);

  assert.equal(
    formatBusyMissedCallMessage('Arjun Mehta', 'Weekend Trekkers'),
    'Missed call from Arjun Mehta - you were in a call',
  );
  assert.equal(
    formatBusyMissedCallMessage(null, 'Weekend Trekkers'),
    'Missed call from Weekend Trekkers - you were in a call',
  );
  assert.equal(
    formatBusyMissedCallMessage('', ''),
    'Missed call from someone - you were in a call',
  );
});

test('CallButtonView, DirectHeader, DirectProfile, and EventCallPanelView show "Return to call" when inCall', async () => {
  const { AuthClient, AuthProvider } = await vite.ssrLoadModule('/src/shared/auth/index.ts');
  const { ToastProvider } = await vite.ssrLoadModule('/src/components/ui/index.ts');
  const { CallButtonView } = await vite.ssrLoadModule('/src/features/calls/CallButton.tsx');
  const { DirectHeader } = await vite.ssrLoadModule('/src/features/chat/DirectHeader.tsx');
  const { DirectProfile } = await vite.ssrLoadModule('/src/features/chat/DirectProfile.tsx');
  const { EventCallPanelView } = await vite.ssrLoadModule('/src/features/events/EventPanels.tsx');

  const callBtn = renderToStaticMarkup(
    React.createElement(CallButtonView, {
      activeCall: null,
      inCall: true,
      compact: true,
      onReturnToCall: noop,
      onStart: noop,
      onJoin: noop,
    }),
  );
  assert.match(callBtn, /Return to call/);
  assert.doesNotMatch(callBtn, /Start video call|Start audio call|Join call/);

  const directHeader = renderToStaticMarkup(
    React.createElement(DirectHeader, {
      userId: CALLER_ID,
      name: 'Arjun Mehta',
      status: 'online',
      onCall: noop,
      callingType: null,
      canCall: true,
      inCall: true,
      onReturnToCall: noop,
      onBack: noop,
      onSearch: noop,
      onOpenProfile: noop,
    }),
  );
  assert.match(directHeader, /Return to call/);
  assert.doesNotMatch(directHeader, /aria-label="Audio call Arjun Mehta"/);
  assert.doesNotMatch(directHeader, /aria-label="Video call Arjun Mehta"/);

  const directProfile = renderToStaticMarkup(
    React.createElement(
      ToastProvider,
      null,
      React.createElement(
        AuthProvider,
        { client: new AuthClient({ storage: new MemoryStorage() }), initialSession: SESSION },
        React.createElement(DirectProfile, {
          chat: {
            conversationId: 'conv-1',
            peerUserId: CALLER_ID,
            canSend: true,
          },
          name: 'Arjun Mehta',
          status: 'online',
          onCall: noop,
          inCall: true,
          onReturnToCall: noop,
          onBack: noop,
          onOpenChat: noop,
        }),
      ),
    ),
  );
  assert.match(directProfile, /Return to call/);
  assert.doesNotMatch(directProfile, /Video Call/);

  const eventPanel = renderToStaticMarkup(
    React.createElement(EventCallPanelView, {
      isManager: true,
      callable: true,
      activeCall: null,
      inCall: true,
      onReturnToCall: noop,
      onCall: noop,
      onNotify: noop,
      onJoin: noop,
    }),
  );
  assert.match(eventPanel, /Return to call/);
  assert.match(eventPanel, /Notify members/);
  assert.doesNotMatch(eventPanel, /Call the group \(audio\)|Call the group \(video\)/);
});

test('all call entry components using useCallEntry show "Return to call" when a persistent call is active', async () => {
  const { AuthClient, AuthProvider } = await vite.ssrLoadModule('/src/shared/auth/index.ts');
  const { ToastProvider } = await vite.ssrLoadModule('/src/components/ui/index.ts');
  const { CallsContext, DirectCallButtons } = await vite.ssrLoadModule('/src/features/calls/index.ts');
  const { MemberProfileModal } = await vite.ssrLoadModule('/src/features/blocks/index.ts');
  const { CallCard } = await vite.ssrLoadModule('/src/features/chat/cards/CallCard.tsx');
  const { ContactsPage } = await vite.ssrLoadModule('/src/features/contacts/ContactsPage.tsx');

  const fakeCallsContext = {
    client: {},
    persistentCalls: true,
    incomingCall: null,
    incomingGroupName: null,
    incomingCallerName: null,
    incomingBusy: false,
    acceptIncoming: noop,
    acceptCall: noop,
    declineIncoming: async () => undefined,
    declineCall: async () => undefined,
    dismissIncoming: noop,
    startCall: async () => undefined,
    startDirectCall: async () => undefined,
    joinCall: async () => { throw new Error('unused'); },
    endCall: async () => undefined,
    endCallForEveryone: async () => undefined,
    activeSession: { callId: CALL_ID },
    callStatus: 'active',
    viewMode: 'minimised',
    micOn: true,
    cameraOn: true,
    participantCount: 2,
    reconnecting: false,
    elapsedMs: 12_000,
    callBusy: false,
    lastEnded: null,
    clearEnded: noop,
    toggleMic: async () => undefined,
    toggleCamera: async () => undefined,
    switchCamera: async () => undefined,
    minimise: noop,
    maximise: noop,
    openCall: noop,
    setCurrentCallId: noop,
    subscribe: () => noop,
    subscribeNotifications: () => noop,
    connected: true,
    ringAlerts: {
      permission: 'granted',
      soundOn: true,
      enable: async () => 'granted',
      setSoundOn: noop,
      sendTest: async () => true,
    },
  };

  const wrap = (node: React.ReactNode) =>
    renderToStaticMarkup(
      React.createElement(
        ToastProvider,
        null,
        React.createElement(
          AuthProvider,
          { client: new AuthClient({ storage: new MemoryStorage() }), initialSession: SESSION },
          React.createElement(CallsContext.Provider, { value: fakeCallsContext }, node),
        ),
      ),
    );

  const directBtns = wrap(
    React.createElement(DirectCallButtons, {
      targetUserId: CALLER_ID,
      displayName: 'Arjun Mehta',
      compact: true,
    }),
  );
  assert.match(directBtns, /Return to call/);
  assert.doesNotMatch(directBtns, /Audio call Arjun Mehta|Video call Arjun Mehta/);

  const profileModal = wrap(
    React.createElement(MemberProfileModal, {
      member: { userId: CALLER_ID, displayName: 'Arjun Mehta', role: 'MEMBER' },
      initialBlockedByMe: false,
      onClose: noop,
    }),
  );
  assert.match(profileModal, /Return to call/);
  assert.doesNotMatch(profileModal, /Audio call Arjun Mehta|Video call Arjun Mehta/);

  const callCard = wrap(
    React.createElement(CallCard, {
      message: {
        messageId: 'm-1',
        groupId: 'conv-1',
        senderId: CALLER_ID,
        type: 'CALL',
        content: '',
        createdAt: '2026-12-27T10:00:00Z',
        call: { video: true, outcome: 'ANSWERED', durationSeconds: 65 },
      },
      own: false,
      read: true,
      chatEnabled: true,
    }),
  );
  assert.match(callCard, /Return to call/);

  const contacts = wrap(
    React.createElement(ContactsPage, {
      onNavigate: noop,
      initialContacts: [
        {
          userId: CALLER_ID,
          displayName: 'Arjun Mehta',
          email: 'arjun@example.com',
          primarySharedGroupId: GROUP_ID,
          primarySharedGroupName: 'Weekend Trekkers',
          sharedGroupCount: 1,
        },
      ],
    }),
  );
  assert.match(contacts, /Return to call/);
  assert.doesNotMatch(contacts, /Video call Arjun Mehta/);
});

test('CallsProvider auto-declines busy incoming calls and guards against starting a second call', () => {
  const providerSrc = readFileSync(new URL('../src/features/calls/CallsProvider.tsx', import.meta.url), 'utf8');
  assert.match(providerSrc, /isBusyForIncomingCall\(activeSessionRef\.current\?\.callId \?\? null, call\.callId\)/);
  assert.match(providerSrc, /handleBusyIncomingCall\(call\)/);
  assert.match(providerSrc, /client\.declineCall\(call\.callId\)/);
  assert.match(providerSrc, /formatBusyMissedCallMessage\(callerName, groupName\)/);
  assert.match(providerSrc, /if \(persistentCalls && activeSessionRef\.current\) \{\s*setViewMode\('full'\);\s*return;/);
});
