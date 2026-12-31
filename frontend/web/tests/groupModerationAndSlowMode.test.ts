import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer, type ViteDevServer } from 'vite';

const noop = () => undefined;
const ME = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const GROUP = '33333333-3333-4333-8333-333333333333';
const NOW = '2026-12-28T12:00:00Z';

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

test('canDeleteMessage allows owner to delete member messages and parseChatFrame parses QUEUE_UPDATED', async () => {
  const { canDeleteMessage, parseChatFrame } = await vite.ssrLoadModule('/src/features/chat/chatLogic.ts');

  const otherMsg = {
    messageId: 'm1',
    groupId: GROUP,
    senderId: OTHER,
    type: 'TEXT',
    body: 'hello',
    createdAt: NOW,
    deleted: false,
  };
  const systemMsg = { ...otherMsg, messageId: 'm2', senderId: null, type: 'SYSTEM' };

  assert.equal(canDeleteMessage(otherMsg, ME, false), false);
  assert.equal(canDeleteMessage(otherMsg, ME, true), true);
  assert.equal(canDeleteMessage(systemMsg, ME, true), false);

  const parsed = parseChatFrame(JSON.stringify({ type: 'QUEUE_UPDATED', groupId: GROUP, userId: ME }));
  assert.deepEqual(parsed, { type: 'QUEUE_UPDATED', groupId: GROUP, userId: ME });
});

test('GroupInfoPanel renders muted badges, pending join requests, and banned members for the owner', async () => {
  const { GroupInfoPanel } = await vite.ssrLoadModule('/src/features/groups/GroupInfoPanel.tsx');

  const html = renderToStaticMarkup(
    React.createElement(GroupInfoPanel, {
      group: {
        id: GROUP,
        name: 'Rules Group',
        description: null,
        ownerId: ME,
        memberCount: 2,
        createdAt: NOW,
        updatedAt: NOW,
      },
      members: [
        { groupId: GROUP, userId: ME, displayName: 'Owner', role: 'OWNER', joinedAt: NOW },
        { groupId: GROUP, userId: OTHER, displayName: 'Ravi', role: 'MEMBER', joinedAt: NOW, chatMuted: true },
      ],
      memberName: (m: { displayName?: string | null }) => m.displayName ?? 'User',
      currentUserId: ME,
      isOwner: true,
      canManage: true,
      pendingInvites: 0,
      bans: [
        { groupId: GROUP, userId: '44444444-4444-4444-8444-444444444444', bannedBy: ME, reason: 'Spam', createdAt: NOW, displayName: 'Kiran' },
      ],
      joinRequests: [
        { id: 'req-1', groupId: GROUP, userId: '55555555-5555-4555-8555-555555555555', status: 'PENDING', createdAt: NOW, displayName: 'Neha' },
      ],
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
      onUnmuteMember: noop,
      onUnbanMember: noop,
      onApproveJoinRequest: noop,
      onRejectJoinRequest: noop,
    }),
  );

  assert.match(html, /cu-info-role-muted[^>]*>Muted</);
  assert.match(html, /Pending join requests/);
  assert.match(html, /Neha/);
  assert.match(html, /Approve/);
  assert.match(html, /Reject/);
  assert.match(html, /Banned members/);
  assert.match(html, /Kiran/);
  assert.match(html, /Unban/);
});

test('ChatView renders slow-mode queue stack, owner delete controls, and hides voice mic when disallowed', async () => {
  const { ChatView, DEFAULT_CHAT_RULES } = await vite.ssrLoadModule('/src/features/chat/index.ts');

  const html = renderToStaticMarkup(
    React.createElement(ChatView, {
      messages: [
        {
          messageId: 'm1',
          groupId: GROUP,
          senderId: OTHER,
          type: 'TEXT',
          body: 'Member text',
          createdAt: NOW,
          deleted: false,
        },
      ],
      namesById: new Map([[OTHER, 'Ravi']]),
      currentUserId: ME,
      rules: DEFAULT_CHAT_RULES,
      status: 'live',
      draft: '',
      now: new Date(NOW),
      canModerateDelete: true,
      canSendVoice: false,
      voice: { phase: 'idle', onStart: noop } as never,
      slowModeSeconds: 15,
      remainingCooldownSeconds: 8,
      queueClockMs: Date.parse(NOW),
      queuedMessages: [
        {
          queueId: 'q1',
          groupId: GROUP,
          senderId: ME,
          body: 'Queued first',
          scheduledReleaseAt: '2026-12-28T12:00:08Z',
          createdAt: NOW,
          position: 1,
        },
      ],
      onCancelQueued: noop,
      onDraftChange: noop,
      onSend: noop,
      onDelete: noop,
    }),
  );

  assert.match(html, /aria-label="Delete message"/);
  assert.match(html, /Slow mode \(15s\): next slot in 8s/);
  assert.match(html, /Queued stack \(1\/10\)/);
  assert.match(html, /Queued first/);
  assert.match(html, /in 8s/);
  assert.match(html, /aria-label="Cancel queued message"/);
  assert.doesNotMatch(html, /aria-label="Record a voice message"/);
});
