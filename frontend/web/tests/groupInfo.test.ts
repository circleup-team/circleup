import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer, type ViteDevServer } from 'vite';
import { listMembers } from '../src/features/groups/groupMembers.ts';
import type { GroupMemberDto } from '../src/features/groups/types.ts';

const noop = () => undefined;
const member = (userId: string, displayName: string, role: GroupMemberDto['role'] = 'MEMBER'): GroupMemberDto => ({
  groupId: 'g', userId, displayName, role, joinedAt: null,
});
const MEMBERS = [member('z', 'Zoya'), member('b', 'Bala'), member('m', 'Meera', 'ADMIN'), member('o', 'Omar', 'OWNER')];
const nameOf = (m: GroupMemberDto) => m.displayName ?? '';
const ONLINE = new Map([['z', { userId: 'z', online: true, lastSeenAt: null }]]) as never;

let vite: ViteDevServer;
test.before(async () => {
  vite = await createServer({ server: { middlewareMode: true, hmr: false }, appType: 'custom', optimizeDeps: { noDiscovery: true } });
});
test.after(async () => {
  await vite.close();
});

async function page(over: object = {}): Promise<string> {
  const { GroupInfoPanel } = await vite.ssrLoadModule('/src/features/groups/GroupInfoPanel.tsx');
  return renderToStaticMarkup(
    React.createElement(GroupInfoPanel, {
      group: {
        id: 'g', name: 'Goa Trip', description: 'Beach and food', ownerId: 'o', memberCount: 4,
        createdAt: '2026-12-01T09:00:00Z', updatedAt: '2026-12-01T09:00:00Z',
      },
      members: MEMBERS, memberName: nameOf, currentUserId: 'o', isOwner: true, canManage: true, pendingInvites: 0,
      onClose: noop, onSearch: noop, onOpenSection: noop, onOpenPhotos: noop, onOpenVideos: noop, onOpenFolders: noop, onEdit: noop, onInvite: noop, onLeave: noop,
      onDelete: noop, onSelectMember: noop, onMakeOwner: noop, onRemoveMember: noop, onChangeSettings: noop,
      ...over,
    }),
  );
}
const managed = (html: string) => [...html.matchAll(/aria-label="Manage (.*?)"/g)].map((found) => found[1]);

test('members are listed by role, then who is online, then name, and can be searched', () => {
  const names = (query?: string) => listMembers(MEMBERS, nameOf, ONLINE, query).map(nameOf);
  assert.deepEqual(names(), ['Omar', 'Meera', 'Zoya', 'Bala']);
  assert.deepEqual(names(' BA '), ['Bala']);
  assert.deepEqual(names('nobody'), []);
});

test('the owner sees a top-right More menu instead of action tiles and can manage everyone else', async () => {
  const html = await page();
  assert.doesNotMatch(html, /class="cu-tile"/);
  assert.doesNotMatch(html, /Open Group/);
  assert.match(html, /class="cu-icon-btn cu-info-more"[^>]*aria-label="More"[^>]*aria-haspopup="menu"/);
  assert.match(html, /Beach and food/);
  assert.match(html, /Photos.*Videos.*Folders.*Expenses.*Payments.*Events.*Map/s);
  assert.match(html, /Members <span>4<\/span>/);
  assert.doesNotMatch(html, /cu-info-pill/);
  assert.doesNotMatch(html, /Search in this list/);
  assert.doesNotMatch(html, />Media</);
  assert.doesNotMatch(html, />Files</);
  assert.doesNotMatch(html, />Links</);
  assert.match(html, /Add Members/);
  assert.deepEqual(managed(html), ['Meera', 'Bala', 'Zoya']);
});

test('a plain member cannot invite or manage, and only sees the members list', async () => {
  const html = await page({ isOwner: false, canManage: false, currentUserId: 'b', onChangeSettings: undefined });
  assert.doesNotMatch(html, /class="cu-tile"/);
  assert.match(html, /class="cu-icon-btn cu-info-more"[^>]*aria-label="More"/);
  assert.match(html, /Members <span>4<\/span>/);
  assert.doesNotMatch(html, /Add Members/);
  assert.doesNotMatch(html, /cu-info-pill/);
  assert.doesNotMatch(html, />Media</);
  assert.deepEqual(managed(html), []);
});

test('only the owner sees management controls, while editInfo and invite flags open edit and invite actions', async () => {
  assert.deepEqual(managed(await page({ isOwner: false, canManage: false, currentUserId: 'm' })), []);

  const canInviteHtml = await page({
    isOwner: false,
    canManage: false,
    canInvite: true,
    currentUserId: 'b',
  });
  assert.match(canInviteHtml, /Add Members/);
  assert.deepEqual(managed(canInviteHtml), []);
});

test('group profile photo controls respect editInfoMode (#2) instead of separate admin roles', async () => {
  const withHandlers = { onChangePhoto: noop, onRemovePhoto: noop };

  const ownerHtml = await page(withHandlers);
  assert.match(ownerHtml, /aria-label="Add group photo"/);
  assert.match(ownerHtml, /<input[^>]*type="file"/);

  const memberAllowedHtml = await page({
    ...withHandlers,
    isOwner: false,
    canManage: false,
    canEditInfo: true,
    currentUserId: 'b',
    group: {
      id: 'g',
      name: 'Goa Trip',
      description: 'Beach and food',
      ownerId: 'o',
      memberCount: 4,
      createdAt: '2026-12-01T09:00:00Z',
      updatedAt: '2026-12-01T09:00:00Z',
      avatarUrl: '/api/v1/avatars/groups/g/photo',
    },
  });
  assert.match(memberAllowedHtml, /aria-label="Change group photo"/);
  // Removing it is in the menu and in Group settings, not a button on the photo.
  assert.doesNotMatch(memberAllowedHtml, /aria-label="Remove group photo"/);

  const adminLockedHtml = await page({
    ...withHandlers,
    isOwner: false,
    canManage: false,
    canEditInfo: false,
    currentUserId: 'm',
    group: {
      id: 'g',
      name: 'Goa Trip',
      description: 'Beach and food',
      ownerId: 'o',
      memberCount: 4,
      createdAt: '2026-12-01T09:00:00Z',
      updatedAt: '2026-12-01T09:00:00Z',
      avatarUrl: '/api/v1/avatars/groups/g/photo',
    },
  });
  assert.doesNotMatch(adminLockedHtml, /Add group photo/);
  assert.doesNotMatch(adminLockedHtml, /Change group photo/);
  assert.doesNotMatch(adminLockedHtml, /Remove group photo/);
  assert.doesNotMatch(adminLockedHtml, /<input[^>]*type="file"/);
});
