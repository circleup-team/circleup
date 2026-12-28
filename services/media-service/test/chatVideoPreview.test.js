import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, beforeEach, describe, it } from 'node:test';
import sharp from 'sharp';
import { createApp } from '../src/app.js';
import { createChatAttachmentsService, MAX_CHAT_UPLOAD_MB } from '../src/chatAttachments/chatAttachmentsService.js';
import { HttpError } from '../src/middleware/auth.js';

const GROUP_ID = '11111111-1111-4111-8111-111111111111';
const SENDER = '33333333-3333-4333-8333-333333333333';
const MEMBER = '55555555-5555-4555-8555-555555555555';
const OUTSIDER = '44444444-4444-4444-8444-444444444444';
const picture = (format) =>
  sharp({ create: { width: 800, height: 400, channels: 3, background: '#336699' } }).toFormat(format).toBuffer();

describe('preview pictures of chat videos', () => {
  let server;
  let baseUrl;
  let rows;
  let objects;

  before(async () => {
    const pool = {
      query: async (sql, params) => {
        if (sql.startsWith('INSERT')) {
          const [id, group_id, uploaded_by, kind, file_name, content_type, size_bytes, object_key, thumbnail_key] = params;
          rows.set(id, { id, group_id, uploaded_by, kind, file_name, content_type, size_bytes, object_key, thumbnail_key });
        } else if (sql.startsWith('UPDATE')) {
          rows.get(params[0]).thumbnail_key = params[1];
        }
        return { rows: rows.has(params[0]) ? [rows.get(params[0])] : [] };
      },
    };
    const chatAttachmentsService = createChatAttachmentsService({
      pool,
      rulesService: { getEffectiveRules: async () => ({ mediaEnabled: true, maxFileSizeMb: 100 }) },
      storage: {
        putObjectBuffer: async (key, buffer) => objects.set(key, buffer),
        getObjectBuffer: async (key) => objects.get(key),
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
    objects = new Map();
  });
  after(() => new Promise((resolve) => server.close(resolve)));

  const as = (userId, extra = {}) => ({ 'X-User-Id': userId, 'X-User-Role': 'USER', ...extra });
  const send = async (name, type) =>
    (await fetch(`${baseUrl}/api/v1/groups/${GROUP_ID}/chat-attachments?kind=FILE`, {
      method: 'POST', headers: as(SENDER, { 'Content-Type': type, 'X-File-Name': name }), body: 'not checked here',
    })).json();
  const add = (url, body, userId = SENDER) =>
    fetch(`${baseUrl}${url}/thumbnail`, { method: 'PUT', headers: as(userId, { 'Content-Type': 'image/jpeg' }), body });
  const get = (url, userId = MEMBER) => fetch(`${baseUrl}${url}/thumbnail`, { headers: as(userId) });

  it('is added once by the sender, made small, and shown to members only', async () => {
    const { url } = await send('trip.mp4', 'video/mp4');
    assert.equal((await get(url)).status, 404, 'not the whole video instead');
    const jpeg = await picture('jpeg');
    assert.equal((await add(url, jpeg, MEMBER)).status, 403);
    assert.equal((await add(url, jpeg, OUTSIDER)).status, 403);
    assert.equal((await add(url, jpeg)).status, 204);
    assert.equal((await add(url, jpeg)).status, 409);

    const shown = await get(url);
    assert.equal(shown.status, 200);
    assert.equal(shown.headers.get('content-type'), 'image/jpeg');
    assert.equal((await sharp(Buffer.from(await shown.arrayBuffer())).metadata()).width, 480);
    assert.equal((await get(url, OUTSIDER)).status, 403);
    const video = await fetch(baseUrl + url, { headers: as(MEMBER) });
    assert.equal(video.headers.get('content-type'), 'video/mp4', 'the video itself is unchanged');
  });

  it('takes only a JPEG of at most 2 MB, and only for a video', async () => {
    const { url } = await send('trip.webm', 'application/octet-stream');
    assert.equal((await add(url, '<script>alert(1)</script>')).status, 400);
    assert.equal((await add(url, await picture('png'))).status, 400);
    assert.equal((await add(url, Buffer.alloc(2 * 1024 * 1024 + 1))).status, 413);
    assert.equal((await add(url, await picture('jpeg'))).status, 204);
    assert.equal((await add((await send('notes.pdf', 'application/pdf')).url, await picture('jpeg'))).status, 400);
  });

  it('supports chat video uploads up to 100 MB', () => {
    assert.equal(MAX_CHAT_UPLOAD_MB, 100);
  });
});
