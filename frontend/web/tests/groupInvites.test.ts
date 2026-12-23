import assert from 'node:assert/strict';
import test from 'node:test';
import { createGroupsClient } from '../src/features/groups/groupsClient.ts';
import { extractInviteToken } from '../src/features/groups/validation.ts';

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
