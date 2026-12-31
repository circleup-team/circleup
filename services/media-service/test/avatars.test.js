import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, beforeEach, describe, it } from 'node:test';
import sharp from 'sharp';
import { createApp } from '../src/app.js';
import { AVATAR_SIZE_PX, createAvatarsService } from '../src/avatars/avatarsService.js';
import { createAlbumAccess } from '../src/security/groupAccess.js';

const USER_ID = '33333333-3333-3333-3333-333333333333';
const OTHER_ID = '44444444-4444-4444-4444-444444444444';
const OWNER_ID = '11111111-1111-4111-8111-111111111111';
const ADMIN_ID = '22222222-2222-4222-8222-222222222222';
const MEMBER_ID = '55555555-5555-4555-8555-555555555555';
const GROUP_ID = '66666666-6666-4666-8666-666666666666';

/** user_avatars, group_avatars, and MinIO, kept in memory. */
function fakes() {
  const userRows = new Map();
  const groupRows = new Map();
  const objects = new Map();
  const rowsFor = (sql) => (sql.includes('group_avatars') ? groupRows : userRows);
  const query = async (sql, params = []) => {
    const rows = rowsFor(sql);
    if (sql.startsWith('SELECT id FROM')) {
      return { rows: rows.has(params[0]) ? [{ id: rows.get(params[0]) }] : [] };
    }
    if (sql.startsWith('SELECT 1 FROM')) return { rows: rows.get(params[0]) === params[1] ? [{}] : [] };
    if (sql.startsWith('INSERT INTO')) rows.set(params[0], params[1]);
    if (sql.startsWith('DELETE FROM')) {
      const id = rows.get(params[0]);
      rows.delete(params[0]);
      return { rows: id ? [{ id }] : [] };
    }
    return { rows: [] };
  };
  return {
    objects,
    groupRows,
    roles: new Map([
      [`${GROUP_ID}:${OWNER_ID}`, 'OWNER'],
      [`${GROUP_ID}:${ADMIN_ID}`, 'ADMIN'],
      [`${GROUP_ID}:${MEMBER_ID}`, 'MEMBER'],
    ]),
    editInfoMode: 'OWNER_ONLY',
    rules: { mediaEnabled: true, maxFileSizeMb: 1 },
    pool: { query, connect: async () => ({ query, release() {} }) },
    storage: {
      putObjectBuffer: async (key, buffer) => objects.set(key, buffer),
      getObjectBuffer: async (key) => objects.get(key),
      removeObjects: async (keys) => keys.forEach((key) => objects.delete(key)),
    },
  };
}

const picture = (width = 800, height = 600) =>
  sharp({ create: { width, height, channels: 3, background: '#2277cc' } });

describe('profile photos', () => {
  let server;
  let baseUrl;
  let state;

  before(async () => {
    const service = (...args) => createAvatarsService({
      pool: state.pool,
      storage: state.storage,
      rulesService: { getEffectiveRules: async () => state.rules },
    })[args[0]](...args.slice(1));
    const avatarsService = {
      saveAvatar: (...args) => service('saveAvatar', ...args),
      getAvatar: (...args) => service('getAvatar', ...args),
      deleteAvatar: (...args) => service('deleteAvatar', ...args),
      saveGroupAvatar: (...args) => service('saveGroupAvatar', ...args),
      getGroupAvatar: (...args) => service('getGroupAvatar', ...args),
      deleteGroupAvatar: (...args) => service('deleteGroupAvatar', ...args),
    };
    const groupAccess = createAlbumAccess(
      {
        memberRole: async (groupId, userId) => state.roles.get(`${groupId}:${userId}`) ?? null,
        groupPermissions: async () => ({ editInfoMode: state.editInfoMode }),
      },
      { directParticipants: async () => ({ userIds: [OTHER_ID], canWrite: true }) }
    );
    server = http.createServer(createApp({ rulesService: {}, avatarsService, groupAccess }));
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });
  beforeEach(() => {
    state = fakes();
  });
  after(() => new Promise((resolve) => server.close(resolve)));

  const as = (userId, extra = {}) => ({ 'X-User-Id': userId, 'X-User-Role': 'USER', ...extra });
  const upload = (body, type = 'image/png') =>
    fetch(`${baseUrl}/api/v1/avatars/me`, { method: 'PUT', headers: as(USER_ID, { 'Content-Type': type }), body });

  it('stores a small square JPEG without metadata and gives it to other signed-in users', async () => {
    const withLocation = await picture()
      .jpeg()
      .withExif({ IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '9/1 58/1 0/1' } })
      .toBuffer();
    assert.ok((await sharp(withLocation).metadata()).exif, 'the upload has metadata');

    const saved = await upload(withLocation, 'image/jpeg');
    assert.equal(saved.status, 200);
    const { path } = await saved.json();
    assert.match(path, new RegExp(`^/api/v1/avatars/${USER_ID}/[0-9a-f-]{36}$`));

    const photo = await fetch(baseUrl + path, { headers: as(OTHER_ID) });
    assert.equal(photo.status, 200);
    assert.equal(photo.headers.get('content-type'), 'image/jpeg');
    assert.match(photo.headers.get('cache-control'), /private/);
    const meta = await sharp(Buffer.from(await photo.arrayBuffer())).metadata();
    assert.deepEqual([meta.format, meta.width, meta.height, meta.exif], [
      'jpeg', AVATAR_SIZE_PX, AVATAR_SIZE_PX, undefined,
    ]);
    assert.equal((await fetch(baseUrl + path)).status, 401);
  });

  it('a new photo replaces the old one, and removing it leaves nothing', async () => {
    const png = await picture().png().toBuffer();
    const first = (await (await upload(png)).json()).path;
    const second = (await (await upload(png)).json()).path;
    assert.equal(state.objects.size, 1);
    assert.equal((await fetch(baseUrl + first, { headers: as(USER_ID) })).status, 404);
    assert.equal((await fetch(baseUrl + second, { headers: as(USER_ID) })).status, 200);

    const removed = await fetch(`${baseUrl}/api/v1/avatars/me`, { method: 'DELETE', headers: as(USER_ID) });
    assert.equal(removed.status, 204);
    assert.equal(state.objects.size, 0);
    assert.equal((await fetch(baseUrl + second, { headers: as(USER_ID) })).status, 404);
  });

  it('refuses what is not a photo, whatever it is called', async () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"/>';
    assert.equal((await upload(svg, 'image/svg+xml')).status, 400);
    assert.equal((await upload(svg, 'image/png')).status, 400);
    assert.equal((await upload('hello', 'image/jpeg')).status, 400);
    assert.equal((await upload('', 'image/jpeg')).status, 400);
    assert.equal(state.objects.size, 0);
  });

  it('follows the media rules and the hard limit', async () => {
    assert.equal((await upload(Buffer.alloc(1024 * 1024 + 1), 'image/png')).status, 400);
    assert.equal((await upload(Buffer.alloc(20 * 1024 * 1024 + 1), 'image/png')).status, 413);
    state.rules = { mediaEnabled: false, maxFileSizeMb: 10 };
    assert.equal((await upload(await picture().png().toBuffer())).status, 403);
  });

  it('has no routes when the feature is off', async () => {
    const off = http.createServer(createApp({ rulesService: {} }));
    await new Promise((resolve) => off.listen(0, '127.0.0.1', resolve));
    const res = await fetch(`http://127.0.0.1:${off.address().port}/api/v1/avatars/me`, {
      method: 'DELETE', headers: as(USER_ID),
    });
    await new Promise((resolve) => off.close(resolve));
    assert.equal(res.status, 404);
  });

  it('enforces editInfoMode for group profile photos (OWNER_ONLY vs EVERYONE)', async () => {
    const png = await picture().png().toBuffer();

    const uploadGroup = (userId, body = png) =>
      fetch(`${baseUrl}/api/v1/avatars/groups/${GROUP_ID}`, {
        method: 'PUT',
        headers: as(userId, { 'Content-Type': 'image/png' }),
        body,
      });

    // Under OWNER_ONLY (default), non-owners (members, legacy admins, outsiders) cannot set a photo.
    assert.equal((await uploadGroup(MEMBER_ID)).status, 403);
    assert.equal((await uploadGroup(ADMIN_ID)).status, 403);
    assert.equal((await uploadGroup(OTHER_ID)).status, 403);
    assert.equal(state.objects.size, 0);

    // Group owner can set it, and any group member (not an outsider) can view it.
    const savedByOwner = await uploadGroup(OWNER_ID);
    assert.equal(savedByOwner.status, 200);
    const { path: firstPath } = await savedByOwner.json();
    assert.match(firstPath, new RegExp(`^/api/v1/avatars/groups/${GROUP_ID}/[0-9a-f-]{36}$`));

    const seenByMember = await fetch(baseUrl + firstPath, { headers: as(MEMBER_ID) });
    assert.equal(seenByMember.status, 200);
    assert.equal(seenByMember.headers.get('content-type'), 'image/jpeg');
    const seenByOutsider = await fetch(baseUrl + firstPath, { headers: as(OTHER_ID) });
    assert.equal(seenByOutsider.status, 403);

    // Under OWNER_ONLY, regular member and legacy admin cannot delete the group photo.
    const deletedByMember = await fetch(`${baseUrl}/api/v1/avatars/groups/${GROUP_ID}`, {
      method: 'DELETE',
      headers: as(MEMBER_ID),
    });
    assert.equal(deletedByMember.status, 403);
    assert.equal((await fetch(`${baseUrl}/api/v1/avatars/groups/${GROUP_ID}`, {
      method: 'DELETE',
      headers: as(ADMIN_ID),
    })).status, 403);
    assert.equal((await fetch(baseUrl + firstPath, { headers: as(MEMBER_ID) })).status, 200);

    // When editInfoMode = EVERYONE (#2), group members can replace and delete it, while outsiders stay 403.
    state.editInfoMode = 'EVERYONE';
    const savedByMember = await uploadGroup(MEMBER_ID);
    assert.equal(savedByMember.status, 200);
    const { path: secondPath } = await savedByMember.json();
    assert.equal(state.objects.size, 1);
    assert.equal((await fetch(baseUrl + firstPath, { headers: as(MEMBER_ID) })).status, 404);
    assert.equal((await fetch(baseUrl + secondPath, { headers: as(MEMBER_ID) })).status, 200);
    assert.equal((await uploadGroup(OTHER_ID)).status, 403);

    const deletedWhenOpen = await fetch(`${baseUrl}/api/v1/avatars/groups/${GROUP_ID}`, {
      method: 'DELETE',
      headers: as(MEMBER_ID),
    });
    assert.equal(deletedWhenOpen.status, 204);
    assert.equal(state.objects.size, 0);
    assert.equal((await fetch(baseUrl + secondPath, { headers: as(MEMBER_ID) })).status, 404);
  });
});
