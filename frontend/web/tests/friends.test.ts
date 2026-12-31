import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer, type ViteDevServer } from 'vite';
import type { FriendAccessDto, FriendDto, FriendRequestDto, FriendSuggestionDto } from '../src/features/friends/types.ts';
import type { AuthSession } from '../src/shared/auth/index.ts';

const ME = '11111111-1111-4111-8111-111111111111';
const RAVI = '22222222-2222-4222-8222-222222222222';
const MEERA = '33333333-3333-4333-8333-333333333333';
const GROUP = 'cccc3333-3333-4333-8333-333333333333';
const at = '2026-12-31T10:00:00Z';
const noop = () => undefined;

const SESSION: AuthSession = {
  accessToken: 'header.payload.sig',
  refreshToken: 'mock-refresh-token-001',
  tokenType: 'Bearer',
  expiresAtMs: Date.UTC(2030, 0, 1),
  user: {
    id: ME, name: 'Asha Menon', email: 'asha@example.com', phone: '+919876543210', region: 'in-south',
    orgId: null, role: 'USER', status: 'ACTIVE', avatarUrl: null, createdAt: at,
  },
};

const FRIENDS: FriendDto[] = [
  { userId: MEERA, displayName: 'Meera Nair', since: at },
  { userId: RAVI, displayName: 'Ravi Kumar', since: at },
];
const REQUESTS: FriendRequestDto[] = [
  { id: 'r1', direction: 'INCOMING', userId: RAVI, displayName: 'Ravi Kumar', createdAt: at },
  { id: 'r2', direction: 'OUTGOING', displayName: 'kiran@example.com', createdAt: at },
];
const SUGGESTIONS: FriendSuggestionDto[] = [
  { userId: RAVI, displayName: 'Ravi Kumar', sharedGroupCount: 1, sharedGroupName: 'Goa Trip' },
  { userId: MEERA, displayName: 'Meera Nair', sharedGroupCount: 3, sharedGroupName: 'Book Club' },
];

function accessTo(userId: string, change: Partial<FriendAccessDto> = {}): Map<string, FriendAccessDto> {
  return new Map([[userId, {
    userId, displayName: 'Ravi Kumar', relation: 'NONE', canMessage: true, canCall: true, blocked: false, ...change,
  }]]);
}

class MemoryStorage {
  private readonly values = new Map<string, string>();
  getItem = (key: string) => this.values.get(key) ?? null;
  setItem = (key: string, value: string) => void this.values.set(key, value);
  removeItem = (key: string) => void this.values.delete(key);
}

let vite: ViteDevServer;
test.before(async () => {
  vite = await createServer({
    server: { middlewareMode: true, hmr: false }, appType: 'custom', optimizeDeps: { noDiscovery: true },
  });
});
test.after(async () => {
  await vite.close();
});

const load = (path: string) => vite.ssrLoadModule(path);

/** Renders as the signed-in Asha; {@code incomingCount} is what the provider would have counted. */
async function render(component: unknown, props: object, incomingCount = 0): Promise<string> {
  const { ToastProvider } = await load('/src/components/ui/index.ts');
  const { AuthClient, AuthProvider } = await load('/src/shared/auth/index.ts');
  const { FriendsContext } = await load('/src/features/friends/friendsContext.ts');
  const { RouterProvider } = await load('/src/app/router.tsx');
  const element = [
    [FriendsContext, { value: { incomingCount, version: 0, changed: noop } }],
    [RouterProvider, { initialPath: '/friends' }],
    [AuthProvider, { client: new AuthClient(), initialSession: SESSION }],
    [ToastProvider, null],
  ].reduce(
    (inner, [wrapper, wrapperProps]) => React.createElement(wrapper as never, wrapperProps as never, inner),
    React.createElement(component as never, props),
  );
  return renderToStaticMarkup(element);
}

// ---- friends and requests

test('the friends page lists friends, and says how to get some', async () => {
  const { FriendsPage } = await load('/src/features/friends/FriendsPage.tsx');
  const filled = await render(FriendsPage, { tab: 'friends', onNavigate: noop, initialFriends: FRIENDS });
  assert.match(filled, /Search friends/);
  assert.match(filled, /Meera Nair[\s\S]*Ravi Kumar/);
  assert.doesNotMatch(filled, /cu-badge/, 'no number while nothing waits');
  assert.match(await render(FriendsPage, { tab: 'friends', onNavigate: noop, initialFriends: [] }), /No friends yet[\s\S]*Add friends/);
});

test('the pending tab has incoming and outgoing requests, and the number that wait for me', async () => {
  const { FriendsPage } = await load('/src/features/friends/FriendsPage.tsx');
  const html = await render(FriendsPage, { tab: 'pending', onNavigate: noop, initialRequests: REQUESTS }, 1);
  assert.match(html, /Pending<\/span><span class="cu-badge[^"]*">1</);
  assert.match(html, /Incoming[\s\S]*Ravi Kumar[\s\S]*Decline[\s\S]*Accept[\s\S]*Outgoing[\s\S]*kiran@example\.com[\s\S]*Cancel/);
  const none = await render(FriendsPage, { tab: 'pending', onNavigate: noop, initialRequests: [] });
  assert.match(none, /No requests to answer/);
});

test('the menu has Friends with the number of incoming requests', async () => {
  const { NAV_ITEMS, matchRoute } = await load('/src/app/routes.tsx');
  const { menuPages } = await load('/src/components/layout/menuPages.ts');
  const pages = menuPages(NAV_ITEMS, { isAdmin: false, unreadNotifications: 5, friendRequests: 2 });
  const counts = Object.fromEntries(pages.map(({ id, count }: { id: string; count: number }) => [id, count]));
  assert.equal(counts.friends, 2);
  assert.equal(counts.notifications, 5);
  assert.equal(counts.contacts, 0);
  assert.equal(counts.admin, undefined);
  assert.equal(matchRoute('/friends/requests')?.route.id, 'friends-requests');
});

test('friend notifications open the requests and the friends', async () => {
  const { resolveNotificationTarget } = await load('/src/features/notifications/notificationTarget.ts');
  const open = (notificationType: string) => resolveNotificationTarget({ notificationType, groupId: null, data: { userId: RAVI } });
  assert.equal(open('FRIEND_REQUEST'), '/friends/requests');
  assert.equal(open('FRIEND_ACCEPTED'), '/friends');
});

test('one field takes an email address or a phone number', async () => {
  const { parseContact } = await load('/src/features/friends/friendLogic.ts');
  assert.deepEqual(parseContact(' ravi@example.com '), { target: { email: 'ravi@example.com' } });
  assert.deepEqual(parseContact('98765 43210'), { target: { phone: '+919876543210' } });
  assert.deepEqual(parseContact('+44 20 7946 0958'), { target: { phone: '+442079460958' } });
  assert.match(parseContact('ravi@').problem, /valid email/);
  assert.match(parseContact('12345').problem, /10-digit/);
  assert.match(parseContact(' ').problem, /email address or a phone number/);
});

test('the client uses the gateway paths and shows what the server says', async () => {
  const { createFriendsClient } = await load('/src/features/friends/friendsClient.ts');
  const sent: string[] = [];
  let answer = () => Response.json({ status: 'SENT', message: 'Friend request sent' }, { status: 202 });
  const client = createFriendsClient(async (path: string, init?: RequestInit) => {
    sent.push(`${init?.method ?? 'GET'} ${path} ${init?.body ?? ''}`.trim());
    return answer();
  });
  assert.equal(await client.sendRequest({ email: 'ravi@example.com' }), 'SENT');
  answer = () => Response.json([]);
  await client.listFriends(' ra vi ');
  await client.listRequests('incoming');
  await client.accept('r1');
  await client.decline('r1');
  await client.cancel('r2');
  await client.remove(RAVI);
  await client.access(Array.from({ length: 201 }, (_, i) => `u${i}`));
  await client.savePrivacy({ dmPolicy: 'FRIENDS_ONLY' });
  assert.deepEqual(sent.slice(0, 7), [
    'POST /friends/requests {"email":"ravi@example.com"}',
    'GET /friends?q=ra%20vi',
    'GET /friends/requests?direction=incoming',
    'POST /friends/requests/r1/accept',
    'POST /friends/requests/r1/decline',
    'DELETE /friends/requests/r2',
    `DELETE /friends/${RAVI}`,
  ]);
  assert.equal(sent.filter((line) => line.startsWith('GET /friends/access')).length, 2);
  assert.equal(sent.at(-1), 'PUT /users/me/privacy {"dmPolicy":"FRIENDS_ONLY"}');
  answer = () => Response.json({ status: 429, error: 'TOO_MANY_REQUESTS', message: 'Try again in an hour' }, { status: 429 });
  await assert.rejects(client.sendRequest({ email: 'a@b.co' }), /Try again in an hour/);
});

test('contacts can be asked to name someone who is in no group of mine', async () => {
  const { createGroupsClient } = await load('/src/features/groups/groupsClient.ts');
  const asked: string[] = [];
  const client = createGroupsClient(async (path: string) => {
    asked.push(path);
    return Response.json(path.includes('/contacts') ? [] : [...accessTo(RAVI).values()]);
  }, 'https://localhost:9443/api/v1');
  assert.deepEqual(await client.listContacts(), []);
  assert.equal((await client.listContacts([RAVI]))[0].displayName, 'Ravi Kumar');
  assert.equal(asked.length, 3);
});

// ---- explore and the steps after signing up

test('Explore friends: add by email or phone, people from my groups, then open requests', async () => {
  const { ExploreFriendsPage } = await load('/src/features/contacts/index.ts');
  const props = { onNavigate: noop, initialSuggestions: SUGGESTIONS, initialRequests: REQUESTS };
  const html = await render(ExploreFriendsPage, props);
  assert.match(html, /Email or phone number[\s\S]*Send request[\s\S]*People you may know[\s\S]*Goa Trip[\s\S]*Book Club and 2 more[\s\S]*Incoming[\s\S]*Outgoing/);
  assert.match(html, /aria-label="Add Ravi Kumar"/);
  assert.doesNotMatch(html, /<svg|New group/);
  const empty = await render(ExploreFriendsPage, { onNavigate: noop, isNewUserEmptyState: true, initialSuggestions: [], initialRequests: [] });
  assert.match(empty, /cu-explore-avatars[\s\S]*Find your friends[\s\S]*Send request[\s\S]*New group[\s\S]*Join via invite[\s\S]*Take the tour/);
  assert.doesNotMatch(empty, /Incoming|People you may know|Nobody to suggest/, 'no empty lists for someone new');
});

test('the tour shows one thing at a time and can be skipped at every step', async () => {
  const { AppTour } = await load('/src/features/tour/index.ts');
  const titles = ['Find your friends', 'Join a group', 'Create an event', 'Send your location', 'Split an expense'];
  for (const [initialStep, title] of titles.entries()) {
    const html = await render(AppTour, { onDone: noop, initialStep });
    assert.ok(html.includes(`Step ${initialStep + 1} of 5`));
    assert.ok(html.includes(`>${title}</h1>`));
    const last = initialStep === titles.length - 1;
    assert.equal(html.includes('>Skip<'), !last);
    assert.equal(html.includes('>Done<'), last, 'the last step only has to be closed');
    assert.equal(html.includes('aria-label="Back"'), initialStep > 0);
    // The picture is not read out and has nothing to focus.
    const picture = html.slice(html.indexOf('cu-tour-scene'), html.indexOf('cu-tour-words'));
    assert.doesNotMatch(picture, /<button|<input|<a /);
  }
});

test('both steps after signing up can be skipped', async () => {
  const { OnboardingSteps } = await load('/src/features/friends/OnboardingPage.tsx');
  const props = { steps: 2, onNext: noop, onOpenGroup: noop, onOpenInvite: noop, initialSuggestions: [] };
  const friends = await render(OnboardingSteps, { ...props, step: 'friends' });
  assert.match(friends, /Step 1 of 2[\s\S]*Find your friends[\s\S]*Add a friend by email or phone, or share your invite link[\s\S]*Skip/);
  const group = await render(OnboardingSteps, { ...props, step: 'group' });
  assert.match(group, /Step 2 of 2[\s\S]*Join or create a group[\s\S]*Join[\s\S]*Create a group[\s\S]*Skip/);
  assert.doesNotMatch(await render(OnboardingSteps, { ...props, steps: 1, step: 'friends' }), /Step 1/);
});

test('the steps come once, after signing up; an invite link comes before the friends step', async (t) => {
  const state = await load('/src/features/friends/onboardingState.ts');
  Object.defineProperty(globalThis, 'sessionStorage', { value: new MemoryStorage(), configurable: true });
  t.after(() => Reflect.deleteProperty(globalThis, 'sessionStorage'));

  assert.equal(state.pathAfterSignIn(ME), '/', 'signing in shows nothing');
  state.beginOnboarding(ME);
  assert.equal(state.pathAfterSignIn(ME), '/welcome');
  assert.equal(state.pathAfterSignIn(RAVI), '/', 'only for whoever signed up');
  assert.deepEqual(state.afterOnboardingStep('tour', state.pendingOnboarding(ME)), { step: 'friends' });
  assert.deepEqual(state.afterOnboardingStep('friends', state.pendingOnboarding(ME)), { step: 'group' });
  assert.deepEqual(state.afterOnboardingStep('group', state.pendingOnboarding(ME)), { path: '/' });

  // The invite was accepted first, so only friends are left and the group opens at the end.
  state.onboardingInviteAccepted(ME, GROUP);
  assert.deepEqual(state.afterOnboardingStep('friends', state.pendingOnboarding(ME)), { path: `/groups/${GROUP}/chat` });
  state.onboardingInviteAccepted(ME);
  assert.deepEqual(state.afterOnboardingStep('friends', state.pendingOnboarding(ME)), { path: '/' });

  state.endOnboarding();
  assert.equal(state.pathAfterSignIn(ME), '/');
});

test('someone who signed up through an invite sees the invite first and can go on without it', async (t) => {
  const state = await load('/src/features/friends/onboardingState.ts');
  const { InviteAcceptPage } = await load('/src/features/groups/InviteAcceptPage.tsx');
  const props = { initialToken: 'tok-1', onNavigate: noop };
  assert.match(await render(InviteAcceptPage, props), /My groups/);
  Object.defineProperty(globalThis, 'sessionStorage', { value: new MemoryStorage(), configurable: true });
  t.after(() => Reflect.deleteProperty(globalThis, 'sessionStorage'));
  state.beginOnboarding(ME);
  const html = await render(InviteAcceptPage, props);
  assert.match(html, /Skip/);
  assert.doesNotMatch(html, /My groups/);
});

// ---- privacy

test('the privacy settings show who can message and call me', async () => {
  const { ContactPrivacySetting } = await load('/src/features/friends/ContactPrivacySetting.tsx');
  const html = await render(ContactPrivacySetting, { initial: { dmPolicy: 'FRIENDS_ONLY', callPolicy: 'EVERYONE' } });
  const [messages = '', calls = ''] = html.split('Who can call me');
  assert.match(messages, /Who can message me[\s\S]*Everyone[\s\S]*Friends and people in my groups[\s\S]*checked=""[^>]*\/><span>Friends only/);
  assert.match(calls, /checked=""[^>]*\/><span>Everyone/);
});

test('why someone cannot be contacted', async () => {
  const { refusalText } = await load('/src/features/friends/friendLogic.ts');
  const say = (canMessage: boolean, canCall: boolean, blocked = false) => refusalText('Ravi', { canMessage, canCall, blocked });
  assert.equal(say(true, true), null);
  assert.equal(refusalText('Ravi', undefined), null);
  assert.equal(say(false, true), 'Ravi only accepts messages from friends');
  assert.equal(say(true, false), 'Ravi only accepts calls from friends');
  assert.equal(say(false, false), 'Ravi only accepts messages and calls from friends');
  assert.equal(say(false, false, true), 'You cannot message or call Ravi');
});

test('on a profile and in the contacts, Message and Call give way to the reason and Add friend', async () => {
  const { FriendRefusal } = await load('/src/features/friends/FriendRefusal.tsx');
  const { ContactsPage } = await load('/src/features/contacts/index.ts');
  const contact = { userId: RAVI, displayName: 'Ravi Kumar', sharedGroupCount: 1, primarySharedGroupId: GROUP, primarySharedGroupName: 'Goa Trip' };
  const contacts = (access: Map<string, FriendAccessDto>) =>
    render(ContactsPage, { onNavigate: noop, initialContacts: [contact], initialAccess: access });

  const open = await contacts(accessTo(RAVI));
  assert.match(open, />Chat</);
  assert.match(open, />Call</);
  assert.doesNotMatch(open, /only accepts/);

  const closed = await contacts(accessTo(RAVI, { canMessage: false, canCall: false }));
  assert.match(closed, /Ravi Kumar only accepts messages and calls from friends[\s\S]*Add friend/);
  assert.doesNotMatch(closed, />Chat<|>Call</);

  const noMessages = await contacts(accessTo(RAVI, { canMessage: false }));
  assert.match(noMessages, /only accepts messages from friends/);
  assert.doesNotMatch(noMessages, />Chat</);
  assert.match(noMessages, />Call</);

  const refusal = (change: Partial<FriendAccessDto>) =>
    render(FriendRefusal, { userId: RAVI, name: 'Ravi', access: accessTo(RAVI, { canMessage: false, ...change }).get(RAVI) });
  assert.match(await refusal({ relation: 'OUTGOING', requestId: 'r' }), /Friend request sent/);
  assert.match(await refusal({ relation: 'INCOMING', requestId: 'r' }), /Accept request/);
  assert.doesNotMatch(await refusal({ blocked: true }), /Add friend/);
});

test('the composer gives way to the reason; the messages stay', async () => {
  const { ChatView } = await load('/src/features/chat/GroupChatPanel.tsx');
  const { DEFAULT_CHAT_RULES } = await load('/src/features/chat/chatLogic.ts');
  const { FriendRefusal } = await load('/src/features/friends/FriendRefusal.tsx');
  const chat = (readOnlyReason: string | null) => render(ChatView, {
    conversationKind: 'DIRECT',
    messages: [{ messageId: 'm-1', groupId: GROUP, senderId: RAVI, type: 'TEXT', body: 'Message from before', createdAt: at, deleted: false }],
    namesById: new Map([[RAVI, 'Ravi']]),
    currentUserId: ME,
    rules: DEFAULT_CHAT_RULES,
    status: 'live',
    draft: '',
    sending: false,
    readOnlyReason,
    readOnlyNote: React.createElement(FriendRefusal, {
      userId: RAVI,
      name: 'Ravi',
      access: accessTo(RAVI, { canMessage: false }).get(RAVI),
      text: 'Ravi only accepts messages from friends',
    }),
    onDraftChange: noop,
    onSend: noop,
  });
  const closed = await chat('This person only accepts messages from friends');
  assert.match(closed, /Message from before[\s\S]*cu-chat-readonly[\s\S]*Ravi only accepts messages from friends[\s\S]*Add friend/);
  assert.doesNotMatch(closed, /<textarea/);
  const open = await chat(null);
  assert.match(open, /<textarea/);
  assert.doesNotMatch(open, /only accepts/);
});
