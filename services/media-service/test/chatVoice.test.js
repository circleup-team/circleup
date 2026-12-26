import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, beforeEach, describe, it } from 'node:test';
import { createApp } from '../src/app.js';
import { createChatAttachmentsService } from '../src/chatAttachments/chatAttachmentsService.js';
import { HttpError } from '../src/middleware/auth.js';

const GROUP_ID = '11111111-1111-4111-8111-111111111111';
const USER_ID = '33333333-3333-4333-8333-333333333333';
const OUTSIDER_ID = '44444444-4444-4444-8444-444444444444';

const recording = (start, size = 64) => Buffer.concat([start, Buffer.alloc(size)]);
const WEBM = recording(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]));
const OGG = recording(Buffer.from('OggS'));
const MP4 = recording(Buffer.from('\0\0\0\x18ftypiso5', 'latin1'));

describe('voice messages', () => {
  let server;
  let baseUrl;
  let rows;
  let objects;
  let rules;
  let voiceEnabled;

  before(async () => {
    const pool = {
      query: async (sql, params) => {
        if (sql.startsWith('INSERT')) {
          const [id, group_id, uploaded_by, kind, file_name, content_type, size_bytes, object_key, thumbnail_key] = params;
          const row = { id, group_id, uploaded_by, kind, file_name, content_type, size_bytes, object_key, thumbnail_key };
          rows.set(id, row);
          return { rows: [row] };
        }
        return { rows: rows.has(params[0]) ? [rows.get(params[0])] : [] };
      },
    };
    const service = () => createChatAttachmentsService({
      pool,
      voiceEnabled,
      rulesService: { getEffectiveRules: async () => rules },
      storage: {
        putObjectBuffer: async (key, buffer) => objects.set(key, buffer),
        getObjectBuffer: async (key) => objects.get(key),
        removeObjects: async (keys) => keys.forEach((key) => objects.delete(key)),
      },
    });
    const chatAttachmentsService = {
      uploadAttachment: (args) => service().uploadAttachment(args),
      getAttachmentMeta: (id) => service().getAttachmentMeta(id),
      readAttachmentBytes: (row) => service().readAttachmentBytes(row),
    };
    const groupAccess = {
      requireMember: async (_groupId, user) => {
        if (user.userId === OUTSIDER_ID) throw new HttpError(403, 'Forbidden', 'Not a member');
      },
    };
    server = http.createServer(createApp({ rulesService: {}, chatAttachmentsService, groupAccess }));
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });
  beforeEach(() => {
    rows = new Map();
    objects = new Map();
    rules = { mediaEnabled: true, maxFileSizeMb: 25 };
    voiceEnabled = true;
  });
  after(() => new Promise((resolve) => server.close(resolve)));

  const as = (userId, extra = {}) => ({ 'X-User-Id': userId, 'X-User-Role': 'USER', ...extra });
  const upload = (body, type = 'audio/webm', userId = USER_ID) =>
    fetch(`${baseUrl}/api/v1/groups/${GROUP_ID}/chat-attachments?kind=VOICE`, {
      method: 'POST',
      headers: as(userId, { 'Content-Type': type, 'X-File-Name': 'evil.html' }),
      body,
    });

  it('stores what browsers record and plays it back to members only', async () => {
    for (const [body, contentType, name] of [
      [WEBM, 'audio/webm', 'voice-message.webm'],
      [OGG, 'audio/ogg', 'voice-message.ogg'],
      [MP4, 'audio/mp4', 'voice-message.m4a'],
    ]) {
      const saved = await upload(body, 'text/html');
      assert.equal(saved.status, 201);
      const dto = await saved.json();
      assert.deepEqual([dto.kind, dto.contentType, dto.fileName, dto.sizeBytes, dto.thumbnailUrl], [
        'VOICE', contentType, name, body.length, null,
      ]);
      const audio = await fetch(baseUrl + dto.url, { headers: as(USER_ID) });
      assert.equal(audio.status, 200);
      assert.equal(audio.headers.get('content-type'), contentType);
      assert.equal(audio.headers.get('x-content-type-options'), 'nosniff');
      assert.deepEqual(Buffer.from(await audio.arrayBuffer()), body);
      assert.equal((await fetch(baseUrl + dto.url, { headers: as(OUTSIDER_ID) })).status, 403);
    }
    assert.equal((await upload(WEBM, 'audio/webm', OUTSIDER_ID)).status, 403);
  });

  it('refuses what is not a recording, whatever it is called', async () => {
    for (const body of ['<script>alert(1)</script>', 'OggS', 'hello there, no audio']) {
      assert.equal((await upload(body)).status, 400);
    }
    assert.equal(objects.size, 0);
  });

  it('follows the 10 MB limit, the media rules and the flag', async () => {
    const big = recording(WEBM, 10 * 1024 * 1024);
    const refused = await upload(big);
    assert.equal(refused.status, 400);
    assert.match(JSON.stringify(await refused.json()), /at most 10 MB/);

    rules = { mediaEnabled: true, maxFileSizeMb: 1 };
    assert.equal((await upload(recording(WEBM, 1024 * 1024))).status, 400);
    rules = { mediaEnabled: false, maxFileSizeMb: 25 };
    assert.equal((await upload(WEBM)).status, 403);
    rules = { mediaEnabled: true, maxFileSizeMb: 25 };
    voiceEnabled = false;
    assert.equal((await upload(WEBM)).status, 404);
    assert.equal(objects.size, 0);
  });
});
