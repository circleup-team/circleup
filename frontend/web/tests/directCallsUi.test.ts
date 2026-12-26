import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer, type ViteDevServer } from 'vite';
import type { AuthSession, KeyValueStorage } from '../src/shared/auth/index.ts';
import type { CallDto, CallHistoryItemDto, IncomingCall } from '../src/features/calls/index.ts';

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

const SELF_ID = '11111111-1111-4111-8111-111111111111';
const PEER_ID = '22222222-2222-4222-8222-222222222222';
const CALL_ID = '33333333-3333-4333-8333-333333333333';

const SESSION: AuthSession = {
  accessToken: 'header.payload.sig',
  refreshToken: 'mock-refresh-token-001',
  tokenType: 'Bearer',
  expiresAtMs: Date.UTC(2030, 0, 1),
  user: {
    id: SELF_ID,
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

test('MemberProfileModal and DirectCallButtons render 1:1 audio/video call buttons inside CallsProvider', async () => {
  const { AuthClient, AuthProvider } = await vite.ssrLoadModule('/src/shared/auth/index.ts');
  const { ToastProvider } = await vite.ssrLoadModule('/src/components/ui/index.ts');
  const { CallsProvider, DirectCallButtons } = await vite.ssrLoadModule('/src/features/calls/index.ts');
  const { MemberProfileModal } = await vite.ssrLoadModule('/src/features/blocks/index.ts');

  const wrap = (node: React.ReactNode) =>
    renderToStaticMarkup(
      React.createElement(
        ToastProvider,
        null,
        React.createElement(
          AuthProvider,
          { client: new AuthClient({ storage: new MemoryStorage() }), initialSession: SESSION },
          React.createElement(CallsProvider, { onNavigate: noop, enableSocket: false }, node),
        ),
      ),
    );

  const profileHtml = wrap(
    React.createElement(MemberProfileModal, {
      member: { userId: PEER_ID, displayName: 'Arjun Mehta', role: 'MEMBER' },
      initialBlockedByMe: false,
      onClose: noop,
    }),
  );
  assert.match(profileHtml, /Audio call/);
  assert.match(profileHtml, /Video call/);
  assert.match(profileHtml, /Block user/);

  const blockedHtml = wrap(
    React.createElement(MemberProfileModal, {
      member: { userId: PEER_ID, displayName: 'Arjun Mehta', role: 'MEMBER' },
      initialBlockedByMe: true,
      onClose: noop,
    }),
  );
  assert.doesNotMatch(blockedHtml, /Audio call/);
  assert.doesNotMatch(blockedHtml, /Video call/);
  assert.match(blockedHtml, /Unblock user/);

  const rowButtons = wrap(
    React.createElement(DirectCallButtons, {
      targetUserId: PEER_ID,
      displayName: 'Arjun Mehta',
      compact: true,
    }),
  );
  assert.match(rowButtons, /aria-label="Audio call Arjun Mehta"/);
  assert.match(rowButtons, /aria-label="Video call Arjun Mehta"/);

  const selfButtons = wrap(
    React.createElement(DirectCallButtons, {
      targetUserId: SELF_ID,
      displayName: 'Riya Patel',
    }),
  );
  assert.equal(selfButtons, '');
});

test('IncomingCallScreen, RecentCallRow, and CallEndedView handle 1:1 direct calls without groupId', async () => {
  const { CallEndedView, IncomingCallScreen, RecentCallRow } = await vite.ssrLoadModule(
    '/src/features/calls/index.ts',
  );

  const directRing: IncomingCall = {
    callId: CALL_ID,
    groupId: null,
    callScope: 'DIRECT',
    targetUserId: SELF_ID,
    callType: 'AUDIO',
    startedBy: PEER_ID,
    eventId: null,
    notificationId: 'n-9',
    title: 'Incoming audio call',
    message: 'Tap to answer',
    receivedAt: Date.now(),
  };

  const incomingHtml = renderToStaticMarkup(
    React.createElement(IncomingCallScreen, {
      call: directRing,
      callerName: 'Arjun Mehta',
      onAccept: noop,
      onDecline: noop,
    }),
  );
  assert.match(incomingHtml, /Incoming audio call/);
  assert.match(incomingHtml, />Arjun Mehta</);
  assert.match(incomingHtml, /Arjun Mehta is calling you\./);
  assert.match(incomingHtml, />AM</);
  assert.doesNotMatch(incomingHtml, /calling the group/);

  const directCall: CallDto = {
    callId: CALL_ID,
    groupId: null,
    callScope: 'DIRECT',
    targetUserId: SELF_ID,
    type: 'AUDIO',
    status: 'ENDED',
    startedBy: PEER_ID,
    eventId: null,
    startedAt: '2026-12-25T10:00:00Z',
    endedAt: '2026-12-25T10:00:30Z',
    endReason: 'NO_ANSWER',
  };
  const historyItem: CallHistoryItemDto = { call: directCall, outcome: 'MISSED', answered: false };

  const historyHtml = renderToStaticMarkup(
    React.createElement(RecentCallRow, {
      item: historyItem,
      groupName: 'Arjun Mehta',
      peerId: PEER_ID,
      onNavigate: noop,
    }),
  );
  assert.match(historyHtml, /Arjun Mehta · Direct/);
  assert.match(historyHtml, /Missed audio call/);

  const endedHtml = renderToStaticMarkup(
    React.createElement(CallEndedView, {
      call: directCall,
      groupName: 'Arjun Mehta',
      backLabel: 'Back to calls',
      onBack: noop,
    }),
  );
  assert.match(endedHtml, /Arjun Mehta/);
  assert.match(endedHtml, /Back to calls/);
});
