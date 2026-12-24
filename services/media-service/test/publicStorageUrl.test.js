import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createStorageHelper, toPublicUrl } from '../src/minio.js';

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
});
