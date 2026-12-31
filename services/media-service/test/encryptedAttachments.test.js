import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import express from 'express';
import { createChatAttachmentsRouter } from '../src/chatAttachments/chatAttachmentsRoutes.js';
import { createChatAttachmentsService } from '../src/chatAttachments/chatAttachmentsService.js';

function fakePool() {
  const attachments = new Map();
  const views = new Set();
  return {
    attachments,
    async query(sql, params = []) {
      const text = sql.replace(/\s+/g, ' ').trim();
      if (text.startsWith('INSERT INTO chat_attachments')) {
        const [id, group_id, uploaded_by, kind, file_name, content_type, size_bytes, object_key, thumbnail_key, view_once, encrypted] = params;
        const row = { id, group_id, uploaded_by, kind, file_name, content_type, size_bytes, object_key, thumbnail_key, view_once, encrypted, created_at: new Date('2026-12-31T08:00:00Z') };
        attachments.set(id, row);
        return { rows: [row] };
      }
      if (text.startsWith('SELECT * FROM chat_attachments WHERE id = $1')) {
        const row = attachments.get(params[0]);
        return { rows: row ? [row] : [] };
      }
      if (text.startsWith('UPDATE chat_attachments SET thumbnail_key = $2 WHERE id = $1')) {
        const row = attachments.get(params[0]);
        if (row) row.thumbnail_key = params[1];
        return { rows: [] };
      }
      if (text.startsWith('INSERT INTO chat_attachment_views')) {
        const key = `${params[0]}:${params[1]}`;
        if (views.has(key)) return { rows: [] };
        views.add(key);
        return { rows: [{ attachment_id: params[0] }] };
      }
      throw new Error(`Unexpected SQL: ${text}`);
    },
  };
}

function fakeStorage() {
  const objects = new Map();
  return {
    objects,
    async putObjectBuffer(key, buffer) { objects.set(key, Buffer.from(buffer)); },
    async getObjectBuffer(key) {
      if (!objects.has(key)) throw new Error('missing');
      return objects.get(key);
    },
    async removeObjects(keys) { for (const k of keys) objects.delete(k); },
  };
}

function buildApp(service) {
  const app = express();
  app.use((req, _res, next) => {
    const userId = req.headers['x-test-user'] || '11111111-1111-4111-8111-111111111111';
    req.headers['x-user-id'] = userId;
    req.headers['x-user-role'] = 'USER';
    req.headers['x-user-region'] = 'IN-KL';
    req.headers['x-user-org'] = 'org-1';
    req.gatewayTrusted = true;
    next();
  });
  app.use(createChatAttachmentsRouter(service));
  app.use((err, _req, res, _next) => {
    res.status(err.status || 500).json({ message: err.message });
  });
  return app;
}

describe('encrypted E2EE chat attachments', () => {
  const GROUP = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const SENDER = '11111111-1111-4111-8111-111111111111';
  const RECIPIENT = '22222222-2222-4222-8222-222222222222';

  it('stores opaque ciphertext with generic metadata, accepts encrypted thumbnail, and preserves view-once', async () => {
    const pool = fakePool();
    const storage = fakeStorage();
    const service = createChatAttachmentsService({
      pool,
      storage,
      rulesService: { async getEffectiveRules() { return { mediaEnabled: true, maxFileSizeMb: 100 }; } },
    });
    const app = buildApp(service);
    const server = await new Promise((resolve) => {
      const s = app.listen(0, () => resolve(s));
    });
    try {
      const port = server.address().port;
      const cipherBytes = Buffer.from([0xde, 0xad, 0xbe, 0xef, 1, 2, 3, 4]);
      const up = await fetch(`http://127.0.0.1:${port}/api/v1/groups/${GROUP}/chat-attachments?kind=IMAGE&encrypted=true`, {
        method: 'POST',
        headers: { 'x-test-user': SENDER, 'content-type': 'application/octet-stream', 'x-file-name': 'secret-passport.jpg' },
        body: cipherBytes,
      });
      assert.equal(up.status, 201);
      const saved = await up.json();
      assert.equal(saved.encrypted, true);
      assert.equal(saved.fileName, 'encrypted.bin');
      assert.equal(saved.contentType, 'application/octet-stream');

      const missingThumb = await fetch(`http://127.0.0.1:${port}/api/v1/chat-attachments/${saved.attachmentId}/thumbnail`, {
        headers: { 'x-test-user': RECIPIENT },
      });
      assert.equal(missingThumb.status, 404);

      const thumbBytes = Buffer.from([9, 8, 7, 6]);
      const putThumb = await fetch(`http://127.0.0.1:${port}/api/v1/chat-attachments/${saved.attachmentId}/thumbnail`, {
        method: 'PUT',
        headers: { 'x-test-user': SENDER, 'content-type': 'application/octet-stream' },
        body: thumbBytes,
      });
      assert.equal(putThumb.status, 204);

      const gotThumb = await fetch(`http://127.0.0.1:${port}/api/v1/chat-attachments/${saved.attachmentId}/thumbnail`, {
        headers: { 'x-test-user': RECIPIENT },
      });
      assert.equal(gotThumb.status, 200);
      assert.equal(gotThumb.headers.get('content-type'), 'application/octet-stream');
      assert.deepEqual(Buffer.from(await gotThumb.arrayBuffer()), thumbBytes);

      const voUp = await fetch(`http://127.0.0.1:${port}/api/v1/groups/${GROUP}/chat-attachments?kind=FILE&encrypted=true&viewOnce=true`, {
        method: 'POST',
        headers: { 'x-test-user': SENDER, 'content-type': 'application/octet-stream', 'x-file-name': 'one-time.mp4' },
        body: cipherBytes,
      });
      assert.equal(voUp.status, 201);
      const voSaved = await voUp.json();
      const firstRead = await fetch(`http://127.0.0.1:${port}/api/v1/chat-attachments/${voSaved.attachmentId}`, {
        headers: { 'x-test-user': RECIPIENT },
      });
      assert.equal(firstRead.status, 200);
      assert.match(firstRead.headers.get('cache-control') || '', /no-store/);
      assert.deepEqual(Buffer.from(await firstRead.arrayBuffer()), cipherBytes);

      const secondRead = await fetch(`http://127.0.0.1:${port}/api/v1/chat-attachments/${voSaved.attachmentId}`, {
        headers: { 'x-test-user': RECIPIENT },
      });
      assert.equal(secondRead.status, 410);
    } finally {
      server.close();
    }
  });
});
