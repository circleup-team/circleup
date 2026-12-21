import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, describe, it } from 'node:test';
import { createApp } from '../src/app.js';

const GROUP_ID = '11111111-1111-1111-1111-111111111111';
const ALBUM_ID = '22222222-2222-2222-2222-222222222222';
const USER_ID = '33333333-3333-3333-3333-333333333333';
const MEDIA_ID = '44444444-4444-4444-4444-444444444444';

describe('media-service photos REST API', () => {
  let server;
  let baseUrl;
  let lastCall;

  before(async () => {
    const fakePhotosService = {
      async createUploadUrl(args) {
        lastCall = args;
        return {
          mediaId: MEDIA_ID,
          albumId: args.albumId,
          groupId: args.groupId,
          objectKey: `groups/${args.groupId}/albums/${args.albumId}/${MEDIA_ID}.jpg`,
          contentType: args.contentType,
          uploadUrl: 'http://minio.local/presigned-put',
          expiresInSeconds: 600,
        };
      },
      async confirmUpload(args) {
        lastCall = args;
        return {
          id: MEDIA_ID,
          albumId: args.albumId,
          groupId: args.groupId,
          uploadedBy: args.actor.userId,
          objectKey: args.objectKey,
          thumbnailKey: null,
          contentType: args.contentType,
          sizeBytes: 2048,
          createdAt: '2026-12-21T00:00:00.000Z',
        };
      },
    };

    const app = createApp({ rulesService: {}, photosService: fakePhotosService });
    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });

  after(async () => {
    await new Promise((resolve) => server.close(resolve));
  });

  const authHeaders = {
    'Content-Type': 'application/json',
    'X-User-Id': USER_ID,
    'X-User-Role': 'USER',
    'X-User-Region': 'IN',
    'X-User-Org': 'college-a',
  };

  it('requires authentication on upload-url route', async () => {
    const res = await fetch(`${baseUrl}/api/v1/groups/${GROUP_ID}/photos/upload-url`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ albumId: ALBUM_ID, contentType: 'image/jpeg', sizeBytes: 1024 }),
    });
    assert.equal(res.status, 401);
  });

  it('validates groupId UUID and upload payload', async () => {
    const badGroup = await fetch(`${baseUrl}/api/v1/groups/not-a-uuid/photos/upload-url`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ albumId: ALBUM_ID, contentType: 'image/jpeg', sizeBytes: 1024 }),
    });
    assert.equal(badGroup.status, 400);

    const badMime = await fetch(`${baseUrl}/api/v1/groups/${GROUP_ID}/photos/upload-url`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ albumId: ALBUM_ID, contentType: 'application/pdf', sizeBytes: 1024 }),
    });
    assert.equal(badMime.status, 400);
    assert.equal((await badMime.json()).fieldErrors[0].field, 'contentType');
  });

  it('returns 201 with presigned upload URL for a valid image request', async () => {
    const res = await fetch(`${baseUrl}/api/v1/groups/${GROUP_ID}/photos/upload-url`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ albumId: ALBUM_ID, contentType: 'image/jpeg', sizeBytes: 2048 }),
    });

    assert.equal(res.status, 201);
    const body = await res.json();
    assert.equal(body.mediaId, MEDIA_ID);
    assert.equal(body.uploadUrl, 'http://minio.local/presigned-put');
    assert.equal(body.expiresInSeconds, 600);
    assert.equal(lastCall.groupId, GROUP_ID);
    assert.equal(lastCall.actor.userId, USER_ID);
    assert.equal(lastCall.actor.orgId, 'college-a');
    assert.equal(lastCall.actor.region, 'IN');
  });

  it('requires authentication and validates confirm payload', async () => {
    const objectKey = `groups/${GROUP_ID}/albums/${ALBUM_ID}/${MEDIA_ID}.jpg`;

    const unauth = await fetch(`${baseUrl}/api/v1/groups/${GROUP_ID}/photos/confirm`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ albumId: ALBUM_ID, objectKey, contentType: 'image/jpeg' }),
    });
    assert.equal(unauth.status, 401);

    const badPayload = await fetch(`${baseUrl}/api/v1/groups/${GROUP_ID}/photos/confirm`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ albumId: ALBUM_ID, objectKey: '../bad', contentType: 'image/jpeg' }),
    });
    assert.equal(badPayload.status, 400);
    assert.equal((await badPayload.json()).fieldErrors[0].field, 'objectKey');
  });

  it('returns 201 when confirming a valid uploaded photo', async () => {
    const objectKey = `groups/${GROUP_ID}/albums/${ALBUM_ID}/${MEDIA_ID}.jpg`;
    const res = await fetch(`${baseUrl}/api/v1/groups/${GROUP_ID}/photos/confirm`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ albumId: ALBUM_ID, objectKey, contentType: 'image/jpeg' }),
    });

    assert.equal(res.status, 201);
    const body = await res.json();
    assert.equal(body.id, MEDIA_ID);
    assert.equal(body.objectKey, objectKey);
    assert.equal(body.thumbnailKey, null);
    assert.equal(body.sizeBytes, 2048);
    assert.equal(lastCall.actor.userId, USER_ID);
  });
});
