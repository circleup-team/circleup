import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import sharp from 'sharp';
import { buildThumbnailKey, createThumbnailBuffer } from '../src/photos/thumbnail.js';

describe('thumbnail helpers', () => {
  it('maps groups/ object keys to thumbs/ object keys', () => {
    assert.equal(
      buildThumbnailKey('groups/g1/albums/a1/photo.jpg'),
      'thumbs/g1/albums/a1/photo.jpg'
    );
    assert.equal(buildThumbnailKey('other/photo.png'), 'thumbs/other/photo.png');
  });

  it('resizes an 800x600 PNG down to 300 px wide keeping aspect ratio', async () => {
    const input = await sharp({
      create: { width: 800, height: 600, channels: 3, background: { r: 20, g: 120, b: 220 } },
    })
      .png()
      .toBuffer();

    const thumb = await createThumbnailBuffer(input, 'image/png');
    const meta = await sharp(thumb).metadata();
    assert.equal(meta.format, 'png');
    assert.equal(meta.width, 300);
    assert.equal(meta.height, 225);
  });

  it('resizes JPEG and does not enlarge images smaller than 300 px', async () => {
    const smallJpeg = await sharp({
      create: { width: 120, height: 90, channels: 3, background: { r: 200, g: 100, b: 50 } },
    })
      .jpeg()
      .toBuffer();

    const thumb = await createThumbnailBuffer(smallJpeg, 'image/jpeg');
    const meta = await sharp(thumb).metadata();
    assert.equal(meta.format, 'jpeg');
    assert.equal(meta.width, 120);
    assert.equal(meta.height, 90);
  });

  it('TC-MED-05: creates a WebP thumbnail at 300 px while keeping aspect ratio', async () => {
    const input = await sharp({
      create: { width: 600, height: 400, channels: 3, background: { r: 30, g: 80, b: 160 } },
    })
      .webp()
      .toBuffer();

    const thumb = await createThumbnailBuffer(input, 'image/webp');
    const meta = await sharp(thumb).metadata();
    assert.equal(meta.format, 'webp');
    assert.equal(meta.width, 300);
    assert.equal(meta.height, 200);
  });

  it('TC-MED-05: reports invalid image bytes so confirm can fail soft', async () => {
    await assert.rejects(() => createThumbnailBuffer(Buffer.from('not an image'), 'image/jpeg'));
  });
});
