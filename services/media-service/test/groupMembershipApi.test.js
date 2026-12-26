import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, describe, it } from 'node:test';
import { createApp } from '../src/app.js';
import { GroupServiceUnavailableError } from '../src/grpc/groupClient.js';
import { ChatServiceUnavailableError } from '../src/grpc/chatClient.js';
import { createAlbumAccess, createGroupAccess } from '../src/security/groupAccess.js';

const GROUP_ID = '11111111-1111-1111-1111-111111111111';
const ALBUM_ID = '22222222-2222-2222-2222-222222222222';
const PHOTO_ID = '44444444-4444-4444-4444-444444444444';
const MEMBER = '33333333-3333-3333-3333-333333333333';
const OUTSIDER = '55555555-5555-5555-5555-555555555555';
const DOWN = '66666666-6666-6666-6666-666666666666';

describe('media-service checks group membership through Group Service', () => {
  let server;
  let baseUrl;
  const calls = [];
  let trustGateway = true;

  before(async () => {
    const album = { id: ALBUM_ID, groupId: GROUP_ID, name: 'Trip', itemCount: 0 };
    const albumsService = {
      async createAlbum(args) {
        calls.push('createAlbum');
        return { ...album, name: args.name };
      },
      async listGroupAlbums() {
        calls.push('listGroupAlbums');
        return { items: [album], total: 1 };
      },
      async getAlbum() {
        return album;
      },
      async updateAlbum() {
        calls.push('updateAlbum');
        return album;
      },
      async deleteAlbum() {
        calls.push('deleteAlbum');
        return { deleted: true, albumId: ALBUM_ID };
      },
    };
    const photosService = {
      async getPhotoGroupId() {
        return GROUP_ID;
      },
      async getDownloadUrl() {
        calls.push('getDownloadUrl');
        return { photoId: PHOTO_ID, downloadUrl: 'http://minio/x' };
      },
      async deletePhoto() {
        calls.push('deletePhoto');
        return { deleted: true };
      },
      async listAlbumPhotos() {
        calls.push('listAlbumPhotos');
        return { items: [], total: 0 };
      },
      async getGroupStorageUsage() {
        calls.push('getGroupStorageUsage');
        return { groupId: GROUP_ID, albumCount: 1, itemCount: 0, totalBytes: 0 };
      },
    };
    const groupClient = {
      async memberRole(groupId, userId) {
        if (userId === DOWN) throw new GroupServiceUnavailableError('IsMember', new Error('UNAVAILABLE'));
        return groupId === GROUP_ID && userId === MEMBER ? 'MEMBER' : null;
      },
    };

    const app = createApp({
      rulesService: {},
      albumsService,
      photosService,
      gatewayTrust: () => trustGateway,
      groupAccess: createGroupAccess(groupClient),
    });
    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });

  after(async () => {
    await new Promise((resolve) => server.close(resolve));
  });

  async function send(method, path, userId, { role = 'USER', body } = {}) {
    calls.length = 0;
    const headers = { 'X-User-Id': userId, 'X-User-Role': role };
    if (body) headers['Content-Type'] = 'application/json';
    const res = await fetch(`${baseUrl}${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, json: await res.json() };
  }

  it('lets a member list, read and create albums', async () => {
    assert.equal((await send('GET', `/api/v1/groups/${GROUP_ID}/albums`, MEMBER)).status, 200);
    assert.equal((await send('GET', `/api/v1/albums/${ALBUM_ID}`, MEMBER)).status, 200);
    const created = await send('POST', `/api/v1/groups/${GROUP_ID}/albums`, MEMBER, { body: { name: 'New' } });
    assert.equal(created.status, 201);
  });

  it('refuses an outsider on every group-scoped route before touching data', async () => {
    const routes = [
      ['GET', `/api/v1/groups/${GROUP_ID}/albums`],
      ['POST', `/api/v1/groups/${GROUP_ID}/albums`, { name: 'x' }],
      ['GET', `/api/v1/albums/${ALBUM_ID}`],
      ['PUT', `/api/v1/albums/${ALBUM_ID}`, { name: 'x' }],
      ['DELETE', `/api/v1/albums/${ALBUM_ID}`],
      ['GET', `/api/v1/albums/${ALBUM_ID}/photos`],
      ['GET', `/api/v1/photos/${PHOTO_ID}/download-url`],
      ['DELETE', `/api/v1/photos/${PHOTO_ID}`],
      ['GET', `/api/v1/groups/${GROUP_ID}/storage`],
      ['POST', `/api/v1/groups/${GROUP_ID}/photos/upload-url`, { albumId: ALBUM_ID, contentType: 'image/jpeg', sizeBytes: 10 }],
    ];
    for (const [method, path, body] of routes) {
      const res = await send(method, path, OUTSIDER, { body });
      assert.equal(res.status, 403, `${method} ${path} -> ${res.status} ${JSON.stringify(res.json)}`);
      assert.match(res.json.message, /not a member/);
      assert.deepEqual(calls, [], `${method} ${path} reached the service: ${calls}`);
    }
  });

  it('lets a platform admin moderate albums and photos of other groups, but not read them', async () => {
    assert.equal((await send('DELETE', `/api/v1/albums/${ALBUM_ID}`, OUTSIDER, { role: 'ADMIN' })).status, 200);
    assert.equal((await send('DELETE', `/api/v1/photos/${PHOTO_ID}`, OUTSIDER, { role: 'ADMIN' })).status, 200);
    assert.equal((await send('GET', `/api/v1/groups/${GROUP_ID}/albums`, OUTSIDER, { role: 'ADMIN' })).status, 403);
  });

  it('answers 503 when Group Service is down', async () => {
    const res = await send('GET', `/api/v1/groups/${GROUP_ID}/albums`, DOWN);
    assert.equal(res.status, 503);
    assert.deepEqual(calls, []);
  });

  it('rejects identity headers that did not come through APISIX', async () => {
    trustGateway = false;
    try {
      const res = await send('GET', `/api/v1/groups/${GROUP_ID}/albums`, MEMBER);
      assert.equal(res.status, 401);
      assert.match(res.json.message, /only from the API gateway/);
      assert.deepEqual(calls, []);
    } finally {
      trustGateway = true;
    }
  });
});

describe('albums of a direct chat', () => {
  const CHAT_ID = '77777777-7777-4777-8777-777777777777';
  const access = (canWrite, fail = false) => createAlbumAccess(
    { memberRole: async () => null },
    {
      async directParticipants(id) {
        if (fail) throw new ChatServiceUnavailableError('GetDirectParticipants', new Error('UNAVAILABLE'));
        return id === CHAT_ID ? { userIds: [MEMBER.toUpperCase(), DOWN], canWrite } : { userIds: [], canWrite: false };
      },
    },
  );
  const refused = (code) => (err) => err.status === code;

  it('are open to its two people only', async () => {
    assert.equal(await access(true).requireMember(CHAT_ID, { userId: MEMBER }, { adding: true }), 'MEMBER');
    await assert.rejects(access(true).requireMember(CHAT_ID, { userId: OUTSIDER }), refused(403));
    await assert.rejects(access(true).requireMember(GROUP_ID, { userId: MEMBER }), refused(403));
  });

  it('can be seen but not added to after a block', async () => {
    assert.equal(await access(false).requireMember(CHAT_ID, { userId: MEMBER }), 'MEMBER');
    await assert.rejects(access(false).requireMember(CHAT_ID, { userId: MEMBER }, { adding: true }), refused(403));
  });

  it('are refused while Chat Service cannot answer', async () => {
    await assert.rejects(access(true, true).requireMember(CHAT_ID, { userId: MEMBER }), refused(503));
  });
});
