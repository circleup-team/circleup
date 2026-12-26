import assert from 'node:assert/strict';
import test from 'node:test';
import { groupSettingsMenu, splitArchived, totalUnread } from '../src/features/groups/groupSettings.ts';
import { createGroupsClient } from '../src/features/groups/groupsClient.ts';
import type { GroupDto, GroupSettingsDto } from '../src/features/groups/types.ts';

const group = (id: string): GroupDto => ({
  id, name: id, ownerId: 'a', description: null, metadata: {}, memberCount: 2,
  createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z',
});
const settings = (groupId: string, muted: boolean, archived: boolean): GroupSettingsDto => ({ groupId, muted, archived });

test('archived groups leave the list, muted ones stay, and their unread messages add up', () => {
  const groups = ['goa', 'flat', 'club', 'hike'].map(group);
  const map = new Map([['flat', settings('flat', false, true)], ['club', settings('club', true, false)], ['hike', settings('hike', true, true)]]);
  const { listed, archived } = splitArchived(groups, map);
  assert.deepEqual(listed.map((g) => g.id), ['goa', 'club']);
  assert.deepEqual(archived.map((g) => g.id), ['flat', 'hike']);
  assert.equal(totalUnread(archived, { flat: { unread: 2 }, goa: { unread: 9 }, hike: { unread: 1 } }), 3);
});

test('the group menu offers the opposite of how the group is now', () => {
  const changes: unknown[] = [];
  const labels = (now?: GroupSettingsDto) => groupSettingsMenu(now, (change) => changes.push(change)).map((item) => item.label);
  assert.deepEqual(labels(), ['Mute', 'Archive']);
  assert.deepEqual(labels(settings('goa', true, true)), ['Unmute', 'Unarchive']);
  for (const item of groupSettingsMenu(settings('goa', true, false), (change) => changes.push(change))) item.onSelect?.();
  assert.deepEqual(changes, [{ muted: false }, { archived: true }]);
});

test('the client lists your settings and changes only what it is given', async () => {
  const requests: { url: string; method?: string; body?: unknown }[] = [];
  const client = createGroupsClient(async (url, init) => {
    requests.push({ url, method: init?.method, body: init?.body });
    return new Response('[]', { status: 200 });
  }, 'https://gw/api/v1');
  await client.listGroupSettings();
  await client.updateGroupSettings('goa', { muted: true });
  assert.deepEqual(requests, [
    { url: 'https://gw/api/groups/settings', method: undefined, body: undefined },
    { url: 'https://gw/api/groups/goa/settings', method: 'PATCH', body: '{"muted":true}' },
  ]);
});
