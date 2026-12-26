import type { ChatAttachmentDto } from './types.ts';

export type InlineVideoMimeType = 'video/mp4' | 'video/webm';

const VIDEO_MIME_SET = new Set<string>(['video/mp4', 'video/webm']);

const EXTENSION_TO_VIDEO_MIME: Record<string, InlineVideoMimeType> = {
  mp4: 'video/mp4',
  webm: 'video/webm',
};

function baseMimeType(raw: string | null | undefined): string {
  return String(raw ?? '')
    .split(';')[0]
    .trim()
    .toLowerCase();
}

function fileExtension(fileName: string | null | undefined): string {
  const name = String(fileName ?? '').trim();
  const dot = name.lastIndexOf('.');
  if (dot <= 0 || dot === name.length - 1) return '';
  return name.slice(dot + 1).toLowerCase();
}

/**
 * Returns the browser-playable MIME type for supported chat video attachments (MP4/WebM),
 * matching Media Service's allowed video formats. Returns null for images, voice notes, or
 * non-video files so callers fall back to the existing card UI.
 */
export function videoMimeType(
  attachment: Pick<ChatAttachmentDto, 'kind' | 'contentType' | 'fileName'>,
): InlineVideoMimeType | null {
  if (attachment.kind !== 'FILE') return null;
  const mime = baseMimeType(attachment.contentType);
  if (VIDEO_MIME_SET.has(mime)) {
    return mime as InlineVideoMimeType;
  }
  if (!mime || mime === 'application/octet-stream') {
    return EXTENSION_TO_VIDEO_MIME[fileExtension(attachment.fileName)] ?? null;
  }
  return null;
}

/** Short format badge shown on chat video cards. */
export function videoFormatLabel(mimeType: InlineVideoMimeType): 'MP4' | 'WEBM' {
  return mimeType === 'video/webm' ? 'WEBM' : 'MP4';
}

/** Ensures the object URL carries a playable video MIME type when storage served octet-stream. */
export function normalizeVideoBlob(blob: Blob, mimeType: InlineVideoMimeType): Blob {
  const current = baseMimeType(blob.type);
  if (current === mimeType) return blob;
  if (!current || current === 'application/octet-stream') {
    return new Blob([blob], { type: mimeType });
  }
  return blob;
}
