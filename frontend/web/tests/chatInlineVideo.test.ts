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

const baseAttachment = {
  attachmentId: 'att-1',
  groupId: 'grp-1',
  uploadedBy: 'usr-1',
  kind: 'FILE' as const,
  fileName: 'trip.mp4',
  contentType: 'video/mp4',
  sizeBytes: 2_400_000,
  url: '/api/v1/chat-attachments/att-1',
  thumbnailUrl: null,
  createdAt: '2026-12-27T01:00:00Z',
};

async function renderAttachment(attachment: Record<string, unknown>): Promise<string> {
  const { AuthClient, AuthProvider } = await vite.ssrLoadModule('/src/shared/auth/index.ts');
  const { ChatAttachmentView } = await vite.ssrLoadModule('/src/features/chat/ChatAttachmentView.tsx');
  return renderToStaticMarkup(
    React.createElement(
      AuthProvider,
      { client: new AuthClient({ storage: null }), initialSession: null },
      React.createElement(ChatAttachmentView, { attachment }),
    ),
  );
}

test('videoMimeType recognizes supported MP4 and WebM FILE attachments only', async () => {
  const { normalizeVideoBlob, videoFormatLabel, videoMimeType } = await vite.ssrLoadModule(
    '/src/features/chat/videoAttachment.ts',
  );

  assert.equal(videoMimeType({ kind: 'FILE', contentType: 'video/mp4', fileName: 'clip.mp4' }), 'video/mp4');
  assert.equal(
    videoMimeType({ kind: 'FILE', contentType: 'video/webm; codecs=vp9,opus', fileName: 'demo.webm' }),
    'video/webm',
  );
  assert.equal(
    videoMimeType({ kind: 'FILE', contentType: 'application/octet-stream', fileName: 'holiday.MP4' }),
    'video/mp4',
  );
  assert.equal(videoMimeType({ kind: 'FILE', contentType: '', fileName: 'capture.webm' }), 'video/webm');

  assert.equal(videoMimeType({ kind: 'FILE', contentType: 'application/pdf', fileName: 'notes.pdf' }), null);
  assert.equal(videoMimeType({ kind: 'FILE', contentType: 'video/quicktime', fileName: 'clip.mov' }), null);
  assert.equal(videoMimeType({ kind: 'IMAGE', contentType: 'video/mp4', fileName: 'clip.mp4' }), null);
  assert.equal(videoMimeType({ kind: 'VOICE', contentType: 'audio/webm', fileName: 'voice.webm' }), null);

  assert.equal(videoFormatLabel('video/mp4'), 'MP4');
  assert.equal(videoFormatLabel('video/webm'), 'WEBM');

  const rawOctet = new Blob(['abc'], { type: 'application/octet-stream' });
  assert.equal(normalizeVideoBlob(rawOctet, 'video/mp4').type, 'video/mp4');

  const alreadyTyped = new Blob(['abc'], { type: 'video/webm' });
  assert.equal(normalizeVideoBlob(alreadyTyped, 'video/webm'), alreadyTyped);
});

test('MP4 and WebM chat attachments render click-to-play video card with expand and download controls', async () => {
  const mp4Html = await renderAttachment(baseAttachment);
  assert.match(mp4Html, /cu-chat-video-card/);
  assert.match(mp4Html, /aria-label="Play video trip\.mp4"/);
  assert.match(mp4Html, /aria-label="Open video trip\.mp4"/);
  assert.match(mp4Html, /aria-label="Download trip\.mp4"/);
  assert.match(mp4Html, /2\.3 MB · MP4/);
  assert.doesNotMatch(mp4Html, /<video/);

  const webmHtml = await renderAttachment({
    ...baseAttachment,
    attachmentId: 'att-2',
    fileName: 'screen.webm',
    contentType: 'application/octet-stream',
    sizeBytes: 512_000,
  });
  assert.match(webmHtml, /cu-chat-video-card/);
  assert.match(webmHtml, /500 KB · WEBM/);
});

test('non-video files and images retain existing rendering', async () => {
  const pdfHtml = await renderAttachment({
    ...baseAttachment,
    attachmentId: 'att-3',
    fileName: 'notes.pdf',
    contentType: 'application/pdf',
    sizeBytes: 120_000,
  });
  assert.match(pdfHtml, /cu-chat-file-btn/);
  assert.doesNotMatch(pdfHtml, /cu-chat-video-card/);

  const photoHtml = await renderAttachment({
    ...baseAttachment,
    attachmentId: 'att-4',
    kind: 'IMAGE',
    fileName: 'sunset.jpg',
    contentType: 'image/jpeg',
    thumbnailUrl: '/api/v1/chat-attachments/att-4/thumbnail',
  });
  assert.match(photoHtml, /cu-chat-photo/);
  assert.doesNotMatch(photoHtml, /cu-chat-video-card/);
});
test('staged MP4 video renders a thumbnail video preview with format label before sending', async () => {
  const { ChatView } = await vite.ssrLoadModule('/src/features/chat/GroupChatPanel.tsx');
  const noop = () => undefined;
  const videoFile = new File(['video-bytes'], 'holiday.mp4', { type: 'video/mp4' });
  const html = renderToStaticMarkup(
    React.createElement(ChatView, {
      messages: [],
      loading: false,
      error: null,
      loadingOlder: false,
      hasMore: false,
      draft: '',
      rules: { chatEnabled: true, maxMessageLength: 4000, maxMessagesPerMinute: 30, directMessagesEnabled: true },
      sending: false,
      sendError: null,
      memberName: () => 'You',
      onDraftChange: noop,
      onSend: noop,
      onLoadOlder: noop,
      onRetry: noop,
      stagedAttachments: [
        {
          id: 'staged-1',
          file: videoFile,
          kind: 'FILE',
          previewUrl: 'blob:staged-video-preview',
          previewType: 'video',
        },
      ],
      attachItems: [
        { id: 'chat-photo', label: 'Photo in chat', icon: 'image' },
        { id: 'chat-video', label: 'Video in chat', icon: 'video' },
        { id: 'file', label: 'File', icon: 'file' },
      ],
    }),
  );

  assert.match(html, /cu-chat-staged-video-wrap/);
  assert.match(html, /<video[^>]*src="blob:staged-video-preview"[^>]*muted/);
  assert.match(html, /holiday\.mp4/);
  assert.match(html, /Video \(MP4\)/);
});

test('filterVideoMessages keeps only MP4 and WebM FILE messages', async () => {
  const { filterVideoMessages } = await vite.ssrLoadModule('/src/features/media/GroupVideosPage.tsx');
  const mk = (id: string, kind: string, contentType: string, fileName: string) => ({
    messageId: id,
    groupId: 'grp-1',
    senderId: 'usr-1',
    type: kind === 'IMAGE' ? 'PHOTO' : 'FILE',
    body: '',
    createdAt: '2026-12-27T01:00:00Z',
    deleted: false,
    attachment: {
      attachmentId: `att-${id}`,
      groupId: 'grp-1',
      uploadedBy: 'usr-1',
      kind,
      fileName,
      contentType,
      sizeBytes: 1024,
      url: `/api/v1/chat-attachments/att-${id}`,
      thumbnailUrl: null,
      createdAt: '2026-12-27T01:00:00Z',
    },
  });

  const filtered = filterVideoMessages([
    mk('1', 'FILE', 'video/mp4', 'trip.mp4'),
    mk('2', 'FILE', 'application/pdf', 'notes.pdf'),
    mk('3', 'FILE', 'application/octet-stream', 'clip.webm'),
    mk('4', 'IMAGE', 'image/jpeg', 'pic.jpg'),
  ]);
  assert.deepEqual(filtered.map((m: { messageId: string }) => m.messageId), ['1', '3']);
});
