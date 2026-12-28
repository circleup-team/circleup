import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer, type ViteDevServer } from 'vite';
import {
  defaultGroupPermissions,
  formatSlowModeLabel,
  summarizeGroupPermissions,
} from '../src/features/groups/groupPermissions.ts';
import type { GroupsClient } from '../src/features/groups/groupsClient.ts';
import type { GroupMemberDto } from '../src/features/groups/types.ts';

const noop = () => undefined;
const MEMBERS: GroupMemberDto[] = [
  { groupId: 'g', userId: 'o', role: 'OWNER', displayName: 'Omar', joinedAt: null },
  { groupId: 'g', userId: 'm', role: 'ADMIN', displayName: 'Meera', joinedAt: null },
  { groupId: 'g', userId: 'b', role: 'MEMBER', displayName: 'Bala', joinedAt: null },
];
const nameOf = (member: GroupMemberDto) => member.displayName ?? '';

let vite: ViteDevServer;
test.before(async () => {
  vite = await createServer({ server: { middlewareMode: true, hmr: false }, appType: 'custom', optimizeDeps: { noDiscovery: true } });
});
test.after(async () => {
  await vite.close();
});

test('group permissions default to owner-only for chat, editing info, and invites', () => {
  const defaults = defaultGroupPermissions('g-1');
  assert.equal(defaults.sendMessagesMode, 'OWNER_ONLY');
  assert.equal(defaults.editInfoMode, 'OWNER_ONLY');
  assert.equal(defaults.inviteMembersMode, 'OWNER_ONLY');
  assert.equal(defaults.approveNewMembers, false);
  assert.equal(defaults.allowMemberMedia, true);
  assert.equal(defaults.allowMemberFiles, true);
  assert.equal(defaults.allowMemberVoice, true);
  assert.equal(defaults.allowMemberPolls, true);
  assert.equal(defaults.slowModeSeconds, 0);
  assert.equal(formatSlowModeLabel(0), 'Off');
  assert.equal(formatSlowModeLabel(300), '5m');
  assert.equal(summarizeGroupPermissions(defaults), 'Chat: Owner only · Edit: Owner only · Slow mode: Off');
});

test('only the group owner sees Group permissions controls in GroupInfoPanel', async () => {
  const { GroupInfoPanel } = await vite.ssrLoadModule('/src/features/groups/GroupInfoPanel.tsx');
  const baseProps = {
    group: {
      id: 'g',
      name: 'Goa Trip',
      description: 'Beach and food',
      ownerId: 'o',
      memberCount: 3,
      createdAt: '2026-12-01T09:00:00Z',
      updatedAt: '2026-12-01T09:00:00Z',
    },
    members: MEMBERS,
    memberName: nameOf,
    pendingInvites: 0,
    onClose: noop,
    onSearch: noop,
    onOpenSection: noop,
    onOpenPhotos: noop,
    onOpenVideos: noop,
    onOpenFolders: noop,
    onEdit: noop,
    onInvite: noop,
    onLeave: noop,
    onDelete: noop,
    onSelectMember: noop,
    onMakeOwner: noop,
    onRemoveMember: noop,
    onOpenPermissions: noop,
  };

  const ownerHtml = renderToStaticMarkup(
    React.createElement(GroupInfoPanel, {
      ...baseProps,
      currentUserId: 'o',
      isOwner: true,
      canManage: true,
    }),
  );
  assert.match(ownerHtml, /Group permissions/);
  assert.match(ownerHtml, /Chat: Owner only/);

  const adminHtml = renderToStaticMarkup(
    React.createElement(GroupInfoPanel, {
      ...baseProps,
      currentUserId: 'm',
      isOwner: false,
      canManage: true,
    }),
  );
  assert.doesNotMatch(adminHtml, /Group permissions/);

  const memberHtml = renderToStaticMarkup(
    React.createElement(GroupInfoPanel, {
      ...baseProps,
      currentUserId: 'b',
      isOwner: false,
      canManage: false,
    }),
  );
  assert.doesNotMatch(memberHtml, /Group permissions/);
});

test('GroupPermissionsModal renders owner rules, content toggles, and slow mode timers', async () => {
  const { GroupPermissionsModal } = await vite.ssrLoadModule('/src/features/groups/GroupPermissionsModal.tsx');
  const html = renderToStaticMarkup(
    React.createElement(GroupPermissionsModal, {
      open: true,
      onClose: noop,
      client: {} as GroupsClient,
      groupId: 'g',
      initialPermissions: {
        ...defaultGroupPermissions('g'),
        sendMessagesMode: 'OWNER_ONLY',
        slowModeSeconds: 15,
      },
      onSaved: noop,
    }),
  );
  assert.match(html, /Group permissions/);
  assert.match(html, /Send messages/);
  assert.match(html, /Edit group info/);
  assert.match(html, /Add &amp; invite members/);
  assert.match(html, /Approve new members/);
  assert.match(html, /Photos &amp; videos/);
  assert.match(html, /Files &amp; documents/);
  assert.match(html, /Voice messages/);
  assert.match(html, /Polls/);
  assert.match(html, /Slow mode timer/);
  assert.match(html, />15s<\/button>/);
  assert.match(html, /stack up to 10 queued messages/);
});
