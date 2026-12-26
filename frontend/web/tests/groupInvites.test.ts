import assert from 'node:assert/strict';
import test from 'node:test';
import { createGroupsClient } from '../src/features/groups/groupsClient.ts';
import { extractInviteToken, inviteReadyText, isThisComputerOnly } from '../src/features/groups/validation.ts';
import { resolveNotificationTarget } from '../src/features/notifications/notificationTarget.ts';

// Obviously fake: a random-looking value here trips the gitleaks secret scan.
const CODE = 'invite-code-0001';

test('extractInviteToken takes the token out of whatever was pasted', () => {
  assert.equal(extractInviteToken(CODE), CODE);
  assert.equal(extractInviteToken(`  ${CODE}  `), CODE);
  assert.equal(extractInviteToken(`https://localhost:5173/invites/${CODE}`), CODE);
  assert.equal(extractInviteToken(`https://192.168.0.193:5173/invites/${CODE}?x=1#top`), CODE);
  assert.equal(extractInviteToken(`/invites/${CODE}/`), CODE);
  // A whole link pasted into the box was URL-encoded into the route before.
  assert.equal(extractInviteToken(encodeURIComponent(`https://localhost:5173/invites/${CODE}`)), CODE);
  assert.equal(extractInviteToken(''), '');
  assert.equal(extractInviteToken('%E0%A4%A'), '%E0%A4%A');
});

test('a new invite says who can use it and that nothing is emailed', () => {
  assert.match(inviteReadyText('LINK'), /Anyone with this link can join/);
  assert.match(inviteReadyText('EMAIL'), /this email, they get a notification[\s\S]*do not send emails/);
  assert.match(inviteReadyText('PHONE'), /this number/);
  for (const host of ['localhost', '127.0.0.1', '[::1]']) assert.equal(isThisComputerOnly(host), true, host);
  for (const host of ['192.168.0.193', 'circleup.example']) assert.equal(isThisComputerOnly(host), false, host);
});

test('an invite notification opens the invite, not the group you are not in yet', () => {
  const item = { notificationType: 'GROUP_INVITE', groupId: null, data: { inviteToken: CODE, groupId: 'grp-1' } };
  assert.equal(resolveNotificationTarget(item), `/invites/${CODE}`);
});

test('previewInvite sends the request through the signed-in fetch, not a bare fetch', async () => {
  const calls: string[] = [];
  const client = createGroupsClient(async (url) => {
    calls.push(url);
    return new Response(
      JSON.stringify({ groupName: 'Trip', memberCount: 1, status: 'PENDING', expiresAt: '2030-01-01T00:00:00Z' }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  }, 'https://localhost:5173/api/v1');

  const preview = await client.previewInvite(CODE);
  assert.equal(preview.groupName, 'Trip');
  assert.deepEqual(calls, [`https://localhost:5173/api/invites/${CODE}`]);
});

test('acceptInvite posts without sending userAccountCreatedAt from the client', async () => {
  const requests: { url: string; init: RequestInit }[] = [];
  const client = createGroupsClient(async (url, init = {}) => {
    requests.push({ url, init });
    return new Response(
      JSON.stringify({ id: 'inv-1', groupId: 'grp-1', groupName: 'Trip', status: 'ACCEPTED' }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  }, 'https://localhost:5173/api/v1');

  const accepted = await client.acceptInvite(` ${CODE} `);
  assert.equal(accepted.status, 'ACCEPTED');
  assert.equal(requests.length, 1);
  assert.equal(requests[0]!.url, `https://localhost:5173/api/invites/${CODE}/accept`);
  assert.equal(requests[0]!.init.method, 'POST');
  assert.equal(requests[0]!.init.body, undefined);
});
