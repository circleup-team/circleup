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
  assert.equal(defaults.allowMemberPins, false);
  assert.equal(defaults.slowModeSeconds, 0);
  assert.equal(formatSlowModeLabel(0), 'Off');
  assert.equal(formatSlowModeLabel(300), '5m');
  assert.equal(summarizeGroupPermissions(defaults), 'Chat: Owner only · Edit: Owner only · Slow mode: Off');
});

test('everyone in the group finds Group settings on the info page', async () => {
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
    onOpenGroupSettings: noop,
  };

  const ownerHtml = renderToStaticMarkup(
    React.createElement(GroupInfoPanel, {
      ...baseProps,
      currentUserId: 'o',
      isOwner: true,
      canManage: true,
    }),
  );
  assert.match(ownerHtml, /Group settings/);
  assert.match(ownerHtml, /Chat: Owner only/);

  const adminHtml = renderToStaticMarkup(
    React.createElement(GroupInfoPanel, {
      ...baseProps,
      currentUserId: 'm',
      isOwner: false,
      canManage: true,
    }),
  );
  assert.match(adminHtml, /Group settings/);

  const memberHtml = renderToStaticMarkup(
    React.createElement(GroupInfoPanel, {
      ...baseProps,
      currentUserId: 'b',
      isOwner: false,
      canManage: false,
    }),
  );
  assert.match(memberHtml, /Group settings/);
});

async function renderPermissions(canEdit: boolean) {
  const { ToastProvider } = await vite.ssrLoadModule('/src/components/ui/index.ts');
  const { GroupPermissionsPanel } = await vite.ssrLoadModule('/src/features/groups/GroupPermissionsPanel.tsx');
  return renderToStaticMarkup(
    React.createElement(
      ToastProvider,
      null,
      React.createElement(GroupPermissionsPanel, {
        client: {} as GroupsClient,
        groupId: 'g',
        permissions: { ...defaultGroupPermissions('g'), editInfoMode: 'EVERYONE', slowModeSeconds: 15 },
        canEdit,
        onSaved: noop,
      }),
    ),
  );
}

const RULES = [
  'Send messages',
  'Send photos and videos',
  'Send files',
  'Send voice messages',
  'Create polls',
  'Pin messages',
  'Edit group info',
  'Add and invite members',
  'Approve new members',
];

test('the owner can change every group permission', async () => {
  const html = await renderPermissions(true);
  for (const label of RULES) assert.match(html, new RegExp(label));
  assert.equal(html.match(/role="switch"/g)?.length, RULES.length);
  assert.equal(html.match(/type="radio"/g)?.length, 6);
  assert.match(html, /<input[^>]*checked=""[^>]*\/><span>15 seconds<\/span>/);
});

test('members read the group permissions but get no controls', async () => {
  const html = await renderPermissions(false);
  for (const label of RULES) assert.match(html, new RegExp(label));
  assert.doesNotMatch(html, /<button|<input|<select|role="switch"/);
  assert.match(html, /Edit group info<\/span><span[^>]*>Everyone</);
  assert.match(html, /Send messages<\/span><span[^>]*>Only the owner</);
  assert.match(html, /Create polls<\/span><span[^>]*>Only the owner</, 'polls need the right to write');
  assert.match(html, /Approve new members<\/span><span[^>]*>Off</);
  assert.match(html, /15 seconds/);
});

test('group settings offer members only what they may do', async () => {
  const { GroupSettingsPanel } = await vite.ssrLoadModule('/src/features/groups/GroupSettingsPanel.tsx');
  const { AuthClient, AuthProvider } = await vite.ssrLoadModule('/src/shared/auth/index.ts');
  const render = (isOwner: boolean) =>
    renderToStaticMarkup(
      React.createElement(
        AuthProvider,
        { client: new AuthClient({ storage: null }), initialSession: null },
        React.createElement(GroupSettingsPanel, {
          group: { id: 'g', name: 'Goa Trip', description: 'Beach and food', ownerId: 'o', memberCount: 3, createdAt: '2026-12-01T09:00:00Z', updatedAt: '2026-12-01T09:00:00Z' },
          members: MEMBERS,
          memberName: nameOf,
          isOwner,
          canEditInfo: isOwner,
          canInvite: isOwner,
          pendingInvites: 2,
          joinRequests: 1,
          onChangePhoto: noop,
          onRemovePhoto: noop,
          onEdit: noop,
          onOpenPermissions: noop,
          onOpenMembers: noop,
          onAddMembers: noop,
          onOpenInvites: noop,
          onMakeOwner: noop,
          onLeave: noop,
          onDelete: noop,
        }),
      ),
    );
  const owner = render(true);
  const member = render(false);
  const ownerOnly = ['Add group photo', 'Name and description', 'Transfer ownership', 'Join requests', 'Add members', 'Invite links', 'Delete group'];
  for (const text of ownerOnly) {
    assert.match(owner, new RegExp(text));
    assert.doesNotMatch(member, new RegExp(text));
  }
  for (const text of ['Goa Trip', 'Beach and food', 'Permissions', 'Omar', 'All members', 'Leave group']) {
    assert.match(owner, new RegExp(text));
    assert.match(member, new RegExp(text));
  }
});
