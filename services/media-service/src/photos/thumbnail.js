import sharp from 'sharp';

export const THUMBNAIL_WIDTH_PX = 300;

// Convert groups/<groupId>/albums/<albumId>/<id>.<ext> -> thumbs/<groupId>/albums/<albumId>/<id>.<ext>
export function buildThumbnailKey(objectKey) {
  return objectKey.startsWith('groups/')
    ? `thumbs/${objectKey.slice('groups/'.length)}`
    : `thumbs/${objectKey}`;
}

// Resize an image buffer to 300 px wide without enlarging smaller images.
export async function createThumbnailBuffer(imageBuffer, contentType) {
  const pipeline = sharp(imageBuffer).resize({
    width: THUMBNAIL_WIDTH_PX,
    withoutEnlargement: true,
  });

  if (contentType === 'image/png') {
    return pipeline.png().toBuffer();
  }
  if (contentType === 'image/webp') {
    return pipeline.webp({ quality: 80 }).toBuffer();
  }
  return pipeline.jpeg({ quality: 80 }).toBuffer();
}
