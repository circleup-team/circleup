import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, describe, it } from 'node:test';
import { createApp } from '../src/app.js';

const GROUP_ID = '11111111-1111-1111-1111-111111111111';
const ALBUM_ID = '22222222-2222-2222-2222-222222222222';
const USER_ID = '33333333-3333-3333-3333-333333333333';

describe('media-service albums REST API', () => {
  let server;
  let baseUrl;
  let lastCall;

  before(async () => {
    const sampleAlbum = {
      id: ALBUM_ID,
      groupId: GROUP_ID,
      name: 'Goa Trip',
      description: 'Weekend photos',
      createdBy: USER_ID,
      eventId: null,
      itemCount: 0,
      createdAt: '2026-12-21T00:00:00.000Z',
      updatedAt: '2026-12-21T00:00:00.000Z',
    };

    const fakeAlbumsService = {
      async createAlbum(args) {
        lastCall = args;
        return { ...sampleAlbum, name: args.name, description: args.description };
      },
      async listGroupAlbums(groupId) {
        lastCall = { groupId };
        return { items: [sampleAlbum], total: 1 };
      },
      async getAlbum(albumId) {
        lastCall = { albumId };
        return sampleAlbum;
      },
      async updateAlbum(albumId, actor, patch) {
        lastCall = { albumId, actor, patch };
        return { ...sampleAlbum, ...patch };
      },
      async deleteAlbum(albumId, actor) {
        lastCall = { albumId, actor };
        return { deleted: true, albumId, removedObjects: 0 };
      },
    };

    const app = createApp({ rulesService: {}, albumsService: fakeAlbumsService });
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

  it('requires authentication on album routes', async () => {
    const res = await fetch(`${baseUrl}/api/v1/groups/${GROUP_ID}/albums`);
    assert.equal(res.status, 401);
  });

  it('validates groupId UUID and album payload', async () => {
    const badGroup = await fetch(`${baseUrl}/api/v1/groups/bad-uuid/albums`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ name: 'Trip' }),
    });
    assert.equal(badGroup.status, 400);

    const badBody = await fetch(`${baseUrl}/api/v1/groups/${GROUP_ID}/albums`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ name: '' }),
    });
    assert.equal(badBody.status, 400);
    assert.equal((await badBody.json()).fieldErrors[0].field, 'name');
  });

  it('supports create, list, get, update, and delete', async () => {
    const createRes = await fetch(`${baseUrl}/api/v1/groups/${GROUP_ID}/albums`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ name: 'Goa Trip', description: 'Weekend photos' }),
    });
    assert.equal(createRes.status, 201);
    assert.equal(lastCall.orgId, 'college-a');
    assert.equal(lastCall.region, 'IN');
    assert.equal((await createRes.json()).id, ALBUM_ID);

    const listRes = await fetch(`${baseUrl}/api/v1/groups/${GROUP_ID}/albums`, {
      headers: authHeaders,
    });
    assert.equal(listRes.status, 200);
    assert.equal((await listRes.json()).total, 1);

    const getRes = await fetch(`${baseUrl}/api/v1/albums/${ALBUM_ID}`, {
      headers: authHeaders,
    });
    assert.equal(getRes.status, 200);
    assert.equal((await getRes.json()).name, 'Goa Trip');

    const putRes = await fetch(`${baseUrl}/api/v1/albums/${ALBUM_ID}`, {
      method: 'PUT',
      headers: authHeaders,
      body: JSON.stringify({ name: 'Updated Trip' }),
    });
    assert.equal(putRes.status, 200);
    assert.equal((await putRes.json()).name, 'Updated Trip');

    const delRes = await fetch(`${baseUrl}/api/v1/albums/${ALBUM_ID}`, {
      method: 'DELETE',
      headers: authHeaders,
    });
    assert.equal(delRes.status, 200);
    assert.deepEqual(await delRes.json(), { deleted: true, albumId: ALBUM_ID, removedObjects: 0 });
  });
});
