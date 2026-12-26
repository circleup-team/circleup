import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, beforeEach, describe, it } from 'node:test';
import sharp from 'sharp';
import { createApp } from '../src/app.js';
import { AVATAR_SIZE_PX, createAvatarsService } from '../src/avatars/avatarsService.js';

const USER_ID = '33333333-3333-3333-3333-333333333333';
const OTHER_ID = '44444444-4444-4444-4444-444444444444';

/** user_avatars and MinIO, kept in memory. */
function fakes() {
  const rows = new Map();
  const objects = new Map();
  const query = async (sql, params = []) => {
    if (sql.startsWith('SELECT id FROM')) {
      return { rows: rows.has(params[0]) ? [{ id: rows.get(params[0]) }] : [] };
    }
    if (sql.startsWith('SELECT 1 FROM')) return { rows: rows.get(params[0]) === params[1] ? [{}] : [] };
    if (sql.startsWith('INSERT INTO user_avatars')) rows.set(params[0], params[1]);
    if (sql.startsWith('DELETE FROM')) {
      const id = rows.get(params[0]);
      rows.delete(params[0]);
      return { rows: id ? [{ id }] : [] };
    }
    return { rows: [] };
  };
  return {
    objects,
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
    };
    server = http.createServer(createApp({ rulesService: {}, avatarsService }));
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
});
