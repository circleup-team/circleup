import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, beforeEach, describe, it } from 'node:test';
import sharp from 'sharp';
import { createApp } from '../src/app.js';
import { createChatAttachmentsService } from '../src/chatAttachments/chatAttachmentsService.js';
import { HttpError } from '../src/middleware/auth.js';

const GROUP_ID = '11111111-1111-4111-8111-111111111111';
const SENDER = '33333333-3333-4333-8333-333333333333';
const MEMBER_A = '55555555-5555-4555-8555-555555555555';
const MEMBER_B = '66666666-6666-4666-8666-666666666666';
const OUTSIDER = '44444444-4444-4444-8444-444444444444';

const pngBuffer = () =>
  sharp({ create: { width: 120, height: 80, channels: 3, background: '#1155aa' } }).png().toBuffer();
const jpegBuffer = () =>
  sharp({ create: { width: 120, height: 80, channels: 3, background: '#aa5511' } }).jpeg().toBuffer();

describe('view-once chat photos and videos', () => {
  let server;
  let baseUrl;
  let rows;
  let views;
  let objects;
  let failNextRead;

  before(async () => {
    const pool = {
      query: async (sql, params) => {
        if (sql.startsWith('INSERT INTO chat_attachments')) {
          const [id, group_id, uploaded_by, kind, file_name, content_type, size_bytes, object_key, thumbnail_key, view_once] = params;
          const row = {
            id,
            group_id,
            uploaded_by,
            kind,
            file_name,
            content_type,
            size_bytes,
            object_key,
            thumbnail_key,
            view_once,
            created_at: new Date(),
          };
          rows.set(id, row);
          return { rows: [row] };
        }
        if (sql.startsWith('SELECT * FROM chat_attachments')) {
          return { rows: rows.has(params[0]) ? [rows.get(params[0])] : [] };
        }
        if (sql.startsWith('INSERT INTO chat_attachment_views')) {
          const key = `${params[0]}:${params[1]}`;
          if (views.has(key)) return { rows: [] };
          views.add(key);
          return { rows: [{ attachment_id: params[0] }] };
        }
        if (sql.startsWith('DELETE FROM chat_attachment_views')) {
          views.delete(`${params[0]}:${params[1]}`);
          return { rows: [] };
        }
        return { rows: [] };
      },
    };
    const chatAttachmentsService = createChatAttachmentsService({
      pool,
      rulesService: { getEffectiveRules: async () => ({ mediaEnabled: true, maxFileSizeMb: 100 }) },
      storage: {
        putObjectBuffer: async (key, buffer) => objects.set(key, buffer),
        getObjectBuffer: async (key) => {
          if (failNextRead) {
            failNextRead = false;
            throw new Error('transient minio failure');
          }
          return objects.get(key);
        },
        removeObjects: async (keys) => keys.forEach((key) => objects.delete(key)),
      },
    });
    const groupAccess = {
      requireMember: async (_groupId, user) => {
        if (user.userId === OUTSIDER) throw new HttpError(403, 'Forbidden', 'Not a member');
      },
    };
    server = http.createServer(createApp({ rulesService: {}, chatAttachmentsService, groupAccess }));
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });

  beforeEach(() => {
    rows = new Map();
    views = new Set();
    objects = new Map();
    failNextRead = false;
  });

  after(() => new Promise((resolve) => server.close(resolve)));

  const as = (userId, extra = {}) => ({ 'X-User-Id': userId, 'X-User-Role': 'USER', ...extra });
  const upload = async (kind, name, type, body, viewOnce = true) =>
    fetch(`${baseUrl}/api/v1/groups/${GROUP_ID}/chat-attachments?kind=${kind}&viewOnce=${viewOnce}`, {
      method: 'POST',
      headers: as(SENDER, { 'Content-Type': type, 'X-File-Name': name }),
      body,
    });

  it('rejects viewOnce on non-video files and voice notes', async () => {
    const pdfRes = await upload('FILE', 'doc.pdf', 'application/pdf', Buffer.from('%PDF-1.4'));
    assert.equal(pdfRes.status, 400);

    const voiceRes = await upload('VOICE', 'note.webm', 'audio/webm', Buffer.alloc(16, 1));
    assert.equal(voiceRes.status, 400);
  });

  it('enforces single-open per recipient, skips thumbnail, blocks sender/outsider, and sends no-store headers on photos', async () => {
    const res = await upload('IMAGE', 'secret.png', 'image/png', await pngBuffer());
    assert.equal(res.status, 201);
    const dto = await res.json();
    assert.equal(dto.viewOnce, true);
    assert.equal(dto.thumbnailUrl, null);
    assert.equal(objects.size, 1, 'no thumbnail object stored for view-once photo');

    // Thumbnail endpoint forbidden
    assert.equal((await fetch(`${baseUrl}${dto.url}/thumbnail`, { headers: as(MEMBER_A) })).status, 403);
    // Sender cannot reopen
    assert.equal((await fetch(`${baseUrl}${dto.url}`, { headers: as(SENDER) })).status, 403);
    // Outsider denied
    assert.equal((await fetch(`${baseUrl}${dto.url}`, { headers: as(OUTSIDER) })).status, 403);

    // Transient storage error rolls back the claimed view so Member A can retry
    failNextRead = true;
    assert.equal((await fetch(`${baseUrl}${dto.url}`, { headers: as(MEMBER_A) })).status, 500);

    // Member A opens once -> 200 with no-store
    const firstOpen = await fetch(`${baseUrl}${dto.url}`, { headers: as(MEMBER_A) });
    assert.equal(firstOpen.status, 200);
    assert.match(firstOpen.headers.get('cache-control') || '', /no-store/);
    assert.equal(firstOpen.headers.get('content-disposition'), null);
    // Member A second open -> 410 Gone
    assert.equal((await fetch(`${baseUrl}${dto.url}`, { headers: as(MEMBER_A) })).status, 410);

    // Member B can still open independently once
    const memberBOpen = await fetch(`${baseUrl}${dto.url}`, { headers: as(MEMBER_B) });
    assert.equal(memberBOpen.status, 200);
    assert.equal((await fetch(`${baseUrl}${dto.url}`, { headers: as(MEMBER_B) })).status, 410);
  });

  it('supports view-once videos, blocks preview upload, and serves inline without attachment disposition', async () => {
    const res = await upload('FILE', 'clip.mp4', 'video/mp4', Buffer.from('fake-mp4-bytes'));
    assert.equal(res.status, 201);
    const dto = await res.json();
    assert.equal(dto.viewOnce, true);

    // Preview upload rejected for view-once video
    const previewRes = await fetch(`${baseUrl}${dto.url}/thumbnail`, {
      method: 'PUT',
      headers: as(SENDER, { 'Content-Type': 'image/jpeg' }),
      body: await jpegBuffer(),
    });
    assert.equal(previewRes.status, 400);

    // Recipient opens video once inline
    const first = await fetch(`${baseUrl}${dto.url}`, { headers: as(MEMBER_A) });
    assert.equal(first.status, 200);
    assert.equal(first.headers.get('content-type'), 'video/mp4');
    assert.equal(first.headers.get('content-disposition'), null);
    assert.match(first.headers.get('cache-control') || '', /no-store/);

    // Second open returns 410 Gone
    assert.equal((await fetch(`${baseUrl}${dto.url}`, { headers: as(MEMBER_A) })).status, 410);
  });
});
