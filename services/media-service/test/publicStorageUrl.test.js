import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createPublicMinioClient, createStorageHelper, toPublicUrl } from '../src/minio.js';

const SIGNED =
  'http://minio:9000/circleup-media/groups/g1/albums/a1/p1.jpg?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Signature=abc';

describe('presigned URLs that a browser can use (MINIO_PUBLIC_URL)', () => {
  it('"/" gives a same-origin path with the signed query intact', () => {
    assert.equal(
      toPublicUrl(SIGNED, '/'),
      '/circleup-media/groups/g1/albums/a1/p1.jpg?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Signature=abc'
    );
  });

  it('a public base URL replaces the internal origin, with or without a trailing slash', () => {
    const expected =
      'https://192.168.0.193:9443/circleup-media/groups/g1/albums/a1/p1.jpg?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Signature=abc';
    assert.equal(toPublicUrl(SIGNED, 'https://192.168.0.193:9443'), expected);
    assert.equal(toPublicUrl(SIGNED, 'https://192.168.0.193:9443/'), expected);
  });

  it('unset keeps the URL MinIO signed', () => {
    assert.equal(toPublicUrl(SIGNED, null), SIGNED);
    assert.equal(toPublicUrl(SIGNED, undefined), SIGNED);
  });

  it('the storage helper rewrites both upload (PUT) and download (GET) URLs', async () => {
    const calls = [];
    const client = {
      async presignedPutObject(bucket, key, expiry) {
        calls.push(['put', bucket, key, expiry]);
        return `http://minio:9000/${bucket}/${key}?sig=put`;
      },
      async presignedGetObject(bucket, key, expiry) {
        calls.push(['get', bucket, key, expiry]);
        return `http://minio:9000/${bucket}/${key}?sig=get`;
      },
    };
    const storage = createStorageHelper(client, 'circleup-media', '/');
    assert.equal(await storage.presignedPutUrl('groups/g1/p.jpg', 900), '/circleup-media/groups/g1/p.jpg?sig=put');
    assert.equal(await storage.presignedGetUrl('groups/g1/p.jpg', 900), '/circleup-media/groups/g1/p.jpg?sig=get');
    assert.deepEqual(calls, [
      ['put', 'circleup-media', 'groups/g1/p.jpg', 900],
      ['get', 'circleup-media', 'groups/g1/p.jpg', 900],
    ]);
  });

  it('uses presignClient for presigned URLs while internal client handles server calls', async () => {
    const internalCalls = [];
    const publicCalls = [];

    const internalClient = {
      async statObject(bucket, key) {
        internalCalls.push(['stat', bucket, key]);
        return { size: 512 };
      },
      async getObject(bucket, key) {
        internalCalls.push(['getObject', bucket, key]);
        return (async function* () {
          yield Buffer.from('img');
        })();
      },
      async putObject(bucket, key, buf) {
        internalCalls.push(['putObject', bucket, key, buf.length]);
      },
      async presignedPutObject() {
        throw new Error('internal client should not presign when presignClient is set');
      },
      async presignedGetObject() {
        throw new Error('internal client should not presign when presignClient is set');
      },
    };

    const presignClient = {
      async presignedPutObject(bucket, key, expiry) {
        publicCalls.push(['put', bucket, key, expiry]);
        return `http://localhost:9000/${bucket}/${key}?X-Amz-SignedHeaders=host`;
      },
      async presignedGetObject(bucket, key, expiry) {
        publicCalls.push(['get', bucket, key, expiry]);
        return `http://localhost:9000/${bucket}/${key}?X-Amz-SignedHeaders=host`;
      },
    };

    const storage = createStorageHelper(internalClient, 'circleup-media', null, presignClient);

    const putUrl = await storage.presignedPutUrl('groups/g1/p.jpg', 600);
    const getUrl = await storage.presignedGetUrl('groups/g1/p.jpg', 600);
    assert.ok(putUrl.startsWith('http://localhost:9000/circleup-media/groups/g1/p.jpg?'));
    assert.ok(getUrl.startsWith('http://localhost:9000/circleup-media/groups/g1/p.jpg?'));
    assert.equal(publicCalls.length, 2);

    assert.deepEqual(await storage.statObject('groups/g1/p.jpg'), { size: 512 });
    assert.equal((await storage.getObjectBuffer('groups/g1/p.jpg')).toString('utf8'), 'img');
    await storage.putObjectBuffer('thumbs/g1/p.jpg', Buffer.from('thumb'), 'image/jpeg');
    assert.deepEqual(internalCalls, [
      ['stat', 'circleup-media', 'groups/g1/p.jpg'],
      ['getObject', 'circleup-media', 'groups/g1/p.jpg'],
      ['putObject', 'circleup-media', 'thumbs/g1/p.jpg', 5],
    ]);
  });

  it('createPublicMinioClient returns null when publicEndPoint is unset and Client when set', () => {
    assert.equal(createPublicMinioClient({ publicEndPoint: '' }), null);
    const client = createPublicMinioClient({
      endPoint: 'minio',
      port: 9000,
      useSSL: false,
      publicEndPoint: 'localhost',
      publicPort: 9000,
      publicUseSSL: false,
      accessKey: 'minioadmin',
      secretKey: 'minioadmin123',
    });
    assert.ok(client);
  });
});
