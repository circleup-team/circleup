import assert from 'node:assert/strict';
import test from 'node:test';
import { memberPhotos } from '../src/shared/photos/memberPhotos.ts';
import { deletePhoto, loadPhoto, photoProblem, photoUrlFor, uploadPhoto } from '../src/shared/photos/profilePhotos.ts';

const API = 'https://localhost:9443/api/v1';
const USER = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const PATH = `/api/v1/avatars/${USER}/33333333-3333-4333-8333-333333333333`;

test('only the user’s own CircleUp photo is loaded, and always from this gateway', () => {
  assert.equal(photoUrlFor(USER, `https://localhost:9443${PATH}`, API), `https://localhost:9443${PATH}`);
  assert.equal(photoUrlFor(USER, `https://192.168.1.5:9443${PATH}`, API), `https://localhost:9443${PATH}`);
  assert.equal(photoUrlFor(OTHER, `https://localhost:9443${PATH}`, API), null, 'someone else’s photo');
  assert.equal(photoUrlFor(USER, 'https://example.com/me.jpg', API), null);
  assert.equal(photoUrlFor(USER, 'not a url at all://', API), null);
  assert.equal(photoUrlFor(USER, null, API), null);
});

test('a photo is loaded once per viewer, and tried again after a failure', async () => {
  let calls = 0;
  let status = 404;
  const fetcher = async () => {
    calls += 1;
    return new Response(status === 200 ? 'jpeg' : null, { status });
  };
  assert.equal(await loadPhoto('v1', PATH, fetcher), null);
  status = 200;
  const [first, second] = await Promise.all([loadPhoto('v1', PATH, fetcher), loadPhoto('v1', PATH, fetcher)]);
  assert.match(first!, /^blob:/);
  assert.equal(first, second);
  assert.equal(calls, 2);
  await loadPhoto('v2', PATH, fetcher);
  assert.equal(calls, 3, 'another viewer asks with their own login');
});

test('uploading sends the file itself and returns the address to save', async () => {
  const sent: { path: string; init?: RequestInit }[] = [];
  const fetcher = async (path: string, init?: RequestInit) => {
    sent.push({ path, init });
    return Response.json({ path: PATH });
  };
  const file = new Blob(['x'], { type: 'image/png' });
  assert.equal(await uploadPhoto(file, API, fetcher), `https://localhost:9443${PATH}`);
  assert.equal(sent[0]!.path, '/avatars/me');
  assert.equal(sent[0]!.init!.method, 'PUT');
  assert.equal(sent[0]!.init!.body, file);

  const refused = async () => Response.json({ message: 'Media is disabled' }, { status: 403 });
  await assert.rejects(uploadPhoto(file, API, refused), /Media is disabled/);
  await assert.rejects(deletePhoto(refused), /Media is disabled/);
});

test('files that are not photos, or are too large, are refused before uploading', () => {
  assert.equal(photoProblem({ type: 'image/png', size: 5 }), null);
  assert.match(photoProblem({ type: 'image/svg+xml', size: 5 })!, /JPEG/);
  assert.match(photoProblem({ type: 'image/png', size: 21 * 1024 * 1024 })!, /20 MB/);
});

test('members without a photo are left out', () => {
  assert.deepEqual([...memberPhotos([{ userId: 'a', avatarUrl: 'x' }, { userId: 'b' }, { userId: 'c', avatarUrl: null }])], [
    ['a', 'x'],
  ]);
});
