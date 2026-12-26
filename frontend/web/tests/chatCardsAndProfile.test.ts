import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer, type ViteDevServer } from 'vite';

const ME = '11111111-1111-4111-8111-111111111111';
const RAVI = '22222222-2222-4222-8222-222222222222';
const CONV = 'aaaa1111-1111-4111-8111-111111111111';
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

const message = (type: string, over: object = {}) => ({
  messageId: 'm-1', groupId: CONV, senderId: RAVI, type, body: 'preview text', createdAt: '2026-12-26T09:00:00Z',
  deleted: false, referenceId: 'r-1', ...over,
});
const host = (over: object = {}) => ({
  currentUserId: ME,
  memberName: (id: string) => (id === RAVI ? 'Ravi' : 'You'),
  authorizedFetch: async () => new Response(),
  ...over,
});
async function card(type: string, props: object = {}, over: object = {}): Promise<string> {
  const { MessageContent } = await vite.ssrLoadModule('/src/features/chat/cards/MessageContent.tsx');
  return renderToStaticMarkup(
    React.createElement(MessageContent, {
      message: message(type, over), own: false, read: false, chatEnabled: true, host: host(), ...props,
    }),
  );
}

const event = (over: object = {}) => ({
  eventId: 'r-1', groupId: CONV, title: 'Movie night', description: null, location: 'PVR', startsAt: '2099-01-02T14:00:00Z',
  endsAt: null, status: 'SCHEDULED', createdBy: RAVI, createdAt: '2026-12-26T09:00:00Z', updatedAt: '2026-12-26T09:00:00Z',
  cancelledAt: null, rsvpCounts: { going: 2, maybe: 1, notGoing: 0 }, myRsvp: 'MAYBE', ...over,
});
const events = (list: object[], complete = true) => ({ byId: new Map(list.map((item) => ['r-1', item])), complete });

test('an event card shows the event as it is now and takes an answer', async () => {
  const live = { events: events([event()]), onAnswerEvent: async () => undefined, onOpenEvent: noop };
  const html = await card('EVENT', { host: host(live) });
  assert.match(html, /Movie night/);
  assert.match(html, /PVR/);
  assert.match(html, /2 going · 1 maybe/);
  assert.match(html, /aria-pressed="true"[^>]*>Maybe/);
  assert.match(html, /Open event/);
  assert.doesNotMatch(await card('EVENT', { host: host(live), chatEnabled: false }), /aria-pressed/);

  const cancelled = await card('EVENT', { host: host({ ...live, events: events([event({ status: 'CANCELLED' })]) }) });
  assert.match(cancelled, /Cancelled/);
  assert.doesNotMatch(cancelled, /aria-pressed/);
});

test('an event card shows its preview until the event is loaded and says when it was deleted', async () => {
  assert.match(await card('EVENT'), /<strong>Event<\/strong><span>preview text/);
  assert.match(await card('EVENT', { host: host({ events: events([], false) }) }), /<strong>Event</);
  assert.match(await card('EVENT', { host: host({ events: events([]) }) }), /Deleted event/);
});

test('a payment card says who paid whom', async () => {
  const payment = (fromUserId: string, toUserId: string) =>
    host({ payments: new Map([['r-1', { id: 'r-1', fromUserId, toUserId, amount: 1500, currency: 'INR', createdAt: '' }]]) });
  assert.match(await card('PAYMENT', { host: payment(ME, RAVI) }), /You paid Ravi.*₹1,500\.00/s);
  assert.match(await card('PAYMENT', { host: payment(RAVI, ME) }), /Ravi paid you/);
  assert.match(await card('PAYMENT'), /<strong>Payment<\/strong><span>preview text/);
});

test('a call bubble reads from the side of the one who sees it and calls back', async () => {
  const call = (outcome: string, durationSeconds = 0, video = false) => ({ call: { video, outcome, durationSeconds } });
  const own = { own: true, host: host({ onCall: noop }) };
  assert.match(await card('CALL', {}, call('ANSWERED', 250)), /Incoming call.*4 min/s);
  assert.match(await card('CALL', own, call('ANSWERED', 20, true)), /Outgoing video call.*20 sec/s);
  assert.match(await card('CALL', {}, call('CANCELLED')), /Missed call/);
  assert.match(await card('CALL', own, call('CANCELLED')), /Cancelled call/);
  assert.match(await card('CALL', own, call('MISSED')), /No answer/);
  assert.match(await card('CALL', own, call('DECLINED')), /Declined call/);
  assert.match(await card('CALL', own, call('MISSED')), /Call again/);
  assert.doesNotMatch(await card('CALL', { ...own, chatEnabled: false }, call('MISSED')), /Call again/);

  const { callDuration } = await vite.ssrLoadModule('/src/features/chat/chatLogic.ts');
  assert.deepEqual([0, 59, 60, 3600, 3900].map(callDuration), ['1 sec', '59 sec', '1 min', '1 h', '1 h 5 min']);
  const { previewText } = await vite.ssrLoadModule('/src/features/groups/groupPreviews.ts');
  assert.equal(previewText({ unread: 0, last: message('CALL', call('CANCELLED')) }, ME), 'Missed call');
  assert.equal(previewText({ unread: 0, last: message('CALL', call('CANCELLED')) }, RAVI), 'Cancelled call');
});

test('a personal chat offers expense, event and payment, but no location', async () => {
  const { chatFormItems } = await vite.ssrLoadModule('/src/features/chat/chatFormItems.ts');
  const opened: unknown[] = [];
  const items = chatFormItems((form: unknown) => opened.push(form));
  assert.deepEqual(items.map((item: { id: string }) => item.id), ['expense', 'event', 'payment']);
  items.forEach((item: { onSelect: () => void }) => item.onSelect());
  assert.deepEqual(opened, [{ kind: 'expense' }, { kind: 'event' }, { kind: 'payment' }]);
});

test('only web addresses become links', async () => {
  const { linksIn, sharedByMonth } = await vite.ssrLoadModule('/src/features/chat/chatDisplay.ts');
  assert.deepEqual(linksIn('see https://a.in/x?y=1, (http://b.in) and https://a.in/x?y=1.'), ['https://a.in/x?y=1', 'http://b.in']);
  assert.deepEqual(linksIn('javascript:alert(1) ftp://x.in data:text/html,x "https://'), []);
  const at = (createdAt: string) => message('PHOTO', { createdAt });
  assert.deepEqual(
    sharedByMonth(
      [at('2026-12-20T10:00:00Z'), at('2026-12-02T10:00:00Z'), at('2025-12-02T10:00:00Z')],
      new Date('2026-12-26T10:00:00Z'),
    ).map(({ month, items }: { month: string; items: unknown[] }) => [month, items.length]),
    [['December', 2], ['December 2025', 1]],
  );
});

test('the parts of a personal chat have paths, and its notifications open the chat', async () => {
  const { matchRoute } = await vite.ssrLoadModule('/src/app/routes.tsx');
  for (const view of ['info', 'expenses', 'events']) {
    const match = matchRoute(`/chats/${CONV}/${view}`);
    assert.equal(match?.route.id, `chats-direct-${view}`);
    assert.equal(match?.route.requiresAuth, true);
    assert.equal(match?.params.conversationId, CONV);
  }
  const { resolveNotificationTarget } = await vite.ssrLoadModule('/src/features/notifications/notificationTarget.ts');
  const data = { conversationId: CONV, callScope: 'DIRECT' };
  assert.equal(resolveNotificationTarget({ notificationType: 'EVENT_CREATED', groupId: CONV, data }), `/chats/${CONV}`);
  assert.equal(resolveNotificationTarget({ notificationType: 'EVENT_CREATED', groupId: 'g', data: null }), '/groups/g');
});

test('a muted personal chat and a call make no message sound', async () => {
  const { hasNewMessageToHear } = await vite.ssrLoadModule('/src/features/groups/useMessageSound.ts');
  const before = { [CONV]: { unread: 0, last: null } };
  const after = (type: string) => ({ [CONV]: { unread: 1, last: message(type) } });
  const heard = (type: string, muted: string[]) =>
    hasNewMessageToHear(before, after(type), { userId: ME, settings: new Map(), mutedDirectIds: new Set(muted) });
  assert.equal(heard('TEXT', []), true);
  assert.equal(heard('TEXT', [CONV]), false);
  assert.equal(heard('CALL', []), false);
});

test('the client asks for shared things page by page and changes mute', async () => {
  const { createChatClient } = await vite.ssrLoadModule('/src/features/chat/chatClient.ts');
  const calls: [string, string, unknown][] = [];
  const client = createChatClient(async (url: string, init?: RequestInit) => {
    calls.push([init?.method ?? 'GET', url.replace(/^.*\/api\/v1/, ''), init?.body]);
    return new Response(JSON.stringify({ items: [], hasMore: false, nextBefore: null }), { status: 200 });
  }, 'https://localhost:9443/api/v1');
  await client.listShared(CONV, 'MEDIA', 'm-9');
  await client.setDirectChatMuted(CONV, true);
  assert.deepEqual(calls, [
    ['GET', `/groups/${CONV}/messages/shared?kind=MEDIA&limit=30&before=m-9`, undefined],
    ['PUT', `/chats/direct/${CONV}/mute`, '{"muted":true}'],
  ]);
});

test('the profile of a personal chat has equal tiles, the groups in common and what was shared', async () => {
  const { AuthClient, AuthProvider } = await vite.ssrLoadModule('/src/shared/auth/index.ts');
  const { ToastProvider } = await vite.ssrLoadModule('/src/components/ui/index.ts');
  const { DirectProfile } = await vite.ssrLoadModule('/src/features/chat/DirectProfile.tsx');
  const profile = (over: object = {}) =>
    renderToStaticMarkup(
      React.createElement(ToastProvider, null,
        React.createElement(AuthProvider, { client: new AuthClient(), initialSession: null },
          React.createElement(DirectProfile, {
            chat: { conversationId: CONV, peerUserId: RAVI, createdAt: '', canSend: true, muted: false },
            name: 'Ravi Kumar', status: 'online', online: true,
            contact: { userId: RAVI, displayName: 'Ravi Kumar', sharedGroupCount: 3, primarySharedGroupId: 'g', primarySharedGroupName: 'Goa Trip' },
            onCall: noop, onBack: noop, onOpenChat: noop, onOpenSection: noop, onToggleMute: async () => undefined,
            ...over,
          }))));
  const html = profile();
  assert.deepEqual(
    [...html.matchAll(/class="cu-tile".*?<span>(.*?)<\/span>/g)].map((found) => found[1]),
    ['Open Chat', 'Call', 'Video Call', 'Mute'],
  );
  const sections = (page: string) =>
    [...(/class="cu-info-sections".*?<\/nav>/s.exec(page)?.[0] ?? '').matchAll(/<span>(.*?)<\/span>/g)].map((found) => found[1]);
  assert.deepEqual(sections(html), ['Photos', 'Videos', 'Folders', 'Expenses', 'Payments', 'Events', 'Map']);
  const blocked = profile({ chat: { conversationId: CONV, peerUserId: RAVI, createdAt: '', canSend: false, muted: false } });
  assert.deepEqual(sections(blocked), ['Photos', 'Videos', 'Folders', 'Expenses', 'Payments', 'Events'], 'no map after a block');
  assert.match(html, /Goa Trip and 2 more/);
  assert.match(html, /Media.*Files.*Links/s);
  assert.match(profile({ chat: { conversationId: CONV, peerUserId: RAVI, createdAt: '', canSend: true, muted: true } }), /Unmute/);
});
