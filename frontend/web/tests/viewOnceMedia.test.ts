import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer, type ViteDevServer } from 'vite';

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

const photoMessage = {
  messageId: 'msg-1',
  groupId: 'grp-1',
  senderId: 'usr-sender',
  type: 'PHOTO' as const,
  body: 'Top secret caption',
  createdAt: '2026-12-31T05:00:00Z',
  deleted: false,
  attachment: {
    attachmentId: 'att-1',
    kind: 'IMAGE' as const,
    fileName: 'secret-photo.jpg',
    contentType: 'image/jpeg',
    sizeBytes: 120_000,
    url: '/api/v1/chat-attachments/att-1',
    thumbnailUrl: null,
    viewOnce: true,
    viewedByMe: false,
  },
};

const videoMessage = {
  messageId: 'msg-2',
  groupId: 'grp-1',
  senderId: 'usr-sender',
  type: 'FILE' as const,
  body: 'Do not leak video caption',
  createdAt: '2026-12-31T05:01:00Z',
  deleted: false,
  attachment: {
    attachmentId: 'att-2',
    kind: 'FILE' as const,
    fileName: 'secret-clip.mp4',
    contentType: 'video/mp4',
    sizeBytes: 2_000_000,
    url: '/api/v1/chat-attachments/att-2',
    thumbnailUrl: null,
    viewOnce: true,
    viewedByMe: false,
  },
};

async function renderCard(kind: 'photo' | 'file', message: Record<string, unknown>, own: boolean): Promise<string> {
  const { AuthClient, AuthProvider } = await vite.ssrLoadModule('/src/shared/auth/index.ts');
  const mod = await vite.ssrLoadModule(
    kind === 'photo' ? '/src/features/chat/cards/PhotoCard.tsx' : '/src/features/chat/cards/FileCard.tsx',
  );
  const Card = kind === 'photo' ? mod.PhotoCard : mod.FileCard;
  return renderToStaticMarkup(
    React.createElement(
      AuthProvider,
      { client: new AuthClient({ storage: null }), initialSession: null },
      React.createElement(Card, { message, own, read: false, chatEnabled: true }),
    ),
  );
}

test('view-once logic handles previews, pinning, WS frame parsing, and state updates', async () => {
  const { applyViewOnceOpened, canPinMessage, messagePreviewText, parseChatFrame } = await vite.ssrLoadModule(
    '/src/features/chat/chatLogic.ts',
  );

  assert.equal(messagePreviewText(photoMessage), 'One-time photo');
  assert.equal(messagePreviewText(videoMessage), 'One-time video');
  assert.equal(canPinMessage(photoMessage, true), false);
  assert.equal(canPinMessage(videoMessage, true), false);

  const parsed = parseChatFrame(
    JSON.stringify({
      type: 'VIEW_ONCE_OPENED',
      groupId: 'grp-1',
      messageId: 'msg-1',
      userId: 'usr-recipient',
      lastReadAt: '2026-12-31T05:05:00Z',
    }),
  );
  assert.deepEqual(parsed, {
    type: 'VIEW_ONCE_OPENED',
    groupId: 'grp-1',
    messageId: 'msg-1',
    userId: 'usr-recipient',
    lastReadAt: '2026-12-31T05:05:00Z',
  });

  const updated = applyViewOnceOpened([photoMessage, videoMessage], 'msg-1');
  assert.equal(updated[0].attachment?.viewedByMe, true);
  assert.equal(updated[1].attachment?.viewedByMe, false);
});

test('view-once photo and video cards hide thumbnails, captions, filenames, and download controls', async () => {
  const recipientUnopenedPhoto = await renderCard('photo', photoMessage, false);
  assert.match(recipientUnopenedPhoto, /cu-chat-viewonce/);
  assert.match(recipientUnopenedPhoto, /Tap to view once/);
  assert.match(recipientUnopenedPhoto, /Open one-time photo/);
  assert.doesNotMatch(recipientUnopenedPhoto, /Top secret caption/);
  assert.doesNotMatch(recipientUnopenedPhoto, /secret-photo\.jpg/);
  assert.doesNotMatch(recipientUnopenedPhoto, /<img/);
  assert.doesNotMatch(recipientUnopenedPhoto, /Download/i);
  assert.doesNotMatch(recipientUnopenedPhoto, /disabled=""/);

  const recipientOpenedPhoto = await renderCard(
    'photo',
    { ...photoMessage, attachment: { ...photoMessage.attachment, viewedByMe: true } },
    false,
  );
  assert.match(recipientOpenedPhoto, /cu-chat-viewonce-opened/);
  assert.match(recipientOpenedPhoto, /Opened/);
  assert.match(recipientOpenedPhoto, /disabled=""/);

  const senderPhoto = await renderCard('photo', photoMessage, true);
  assert.match(senderPhoto, /View once · Sent/);
  assert.match(senderPhoto, /disabled=""/);
  assert.doesNotMatch(senderPhoto, /Top secret caption/);

  const recipientUnopenedVideo = await renderCard('file', videoMessage, false);
  assert.match(recipientUnopenedVideo, /Open one-time video/);
  assert.match(recipientUnopenedVideo, /Tap to view once/);
  assert.doesNotMatch(recipientUnopenedVideo, /Do not leak video caption/);
  assert.doesNotMatch(recipientUnopenedVideo, /secret-clip\.mp4/);
  assert.doesNotMatch(recipientUnopenedVideo, /<video/);
  assert.doesNotMatch(recipientUnopenedVideo, /Download/i);
});

test('chat client sends viewOnce query flag and posts openViewOnce endpoint', async () => {
  const { createChatClient } = await vite.ssrLoadModule('/src/features/chat/chatClient.ts');
  const calls: { url: string; init?: RequestInit }[] = [];
  const client = createChatClient(async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    return new Response(
      JSON.stringify({
        messageId: 'msg-1',
        attachmentId: 'att-1',
        opened: true,
        openedAt: '2026-12-31T05:05:00Z',
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  }, 'https://localhost:9443/api/v1');

  const file = new File(['bytes'], 'pic.jpg', { type: 'image/jpeg' });
  await client.uploadAttachment('grp-1', file, 'IMAGE', true);
  await client.openViewOnce('grp-1', 'msg-1');

  assert.equal(calls[0].url, 'https://localhost:9443/api/v1/groups/grp-1/chat-attachments?kind=IMAGE&viewOnce=true');
  assert.equal(calls[0].init?.method, 'POST');
  assert.equal(calls[1].url, 'https://localhost:9443/api/v1/groups/grp-1/messages/msg-1/view-once/open');
  assert.equal(calls[1].init?.method, 'POST');
});
