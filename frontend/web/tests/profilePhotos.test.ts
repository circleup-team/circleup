import assert from 'node:assert/strict';
import test from 'node:test';
import { memberPhotos } from '../src/shared/photos/memberPhotos.ts';
import {
  deleteGroupPhoto,
  deletePhoto,
  groupPhotoUrlFor,
  loadPhoto,
  photoProblem,
  photoUrlFor,
  uploadGroupPhoto,
  uploadPhoto,
} from '../src/shared/photos/profilePhotos.ts';

const API = 'https://localhost:9443/api/v1';
const USER = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const GROUP = '44444444-4444-4444-8444-444444444444';
const PATH = `/api/v1/avatars/${USER}/33333333-3333-4333-8333-333333333333`;
const GROUP_PATH = `/api/v1/avatars/groups/${GROUP}/55555555-5555-4555-8555-555555555555`;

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

test('group photos are validated for the group and uploaded/removed through group endpoints', async () => {
  assert.equal(groupPhotoUrlFor(GROUP, `https://192.168.1.5:9443${GROUP_PATH}`, API), `https://localhost:9443${GROUP_PATH}`);
  assert.equal(groupPhotoUrlFor(OTHER, `https://localhost:9443${GROUP_PATH}`, API), null, 'another group’s photo');
  assert.equal(groupPhotoUrlFor(GROUP, `https://localhost:9443${PATH}`, API), null, 'user avatar path');
  assert.equal(groupPhotoUrlFor(GROUP, 'https://example.com/group.jpg', API), null);

  const sent: { path: string; init?: RequestInit }[] = [];
  const fetcher = async (path: string, init?: RequestInit) => {
    sent.push({ path, init });
    return Response.json({ path: GROUP_PATH });
  };
  const file = new Blob(['x'], { type: 'image/png' });
  assert.equal(await uploadGroupPhoto(GROUP, file, API, fetcher), `https://localhost:9443${GROUP_PATH}`);
  assert.equal(sent[0]!.path, `/avatars/groups/${GROUP}`);
  assert.equal(sent[0]!.init!.method, 'PUT');

  await deleteGroupPhoto(GROUP, fetcher);
  assert.equal(sent[1]!.path, `/avatars/groups/${GROUP}`);
  assert.equal(sent[1]!.init!.method, 'DELETE');

  const refused = async () => Response.json({ message: 'Only group admins can manage the group profile photo' }, { status: 403 });
  await assert.rejects(uploadGroupPhoto(GROUP, file, API, refused), /Only group admins/);
  await assert.rejects(deleteGroupPhoto(GROUP, refused), /Only group admins/);
});
