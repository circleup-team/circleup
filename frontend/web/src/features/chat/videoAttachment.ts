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

const PREVIEW_WIDTH = 480;
const PREVIEW_TIMEOUT_MS = 8000;

/** A picture from the start of a video, as JPEG; null when the browser cannot show the video. */
export function captureVideoFrame(source: Blob): Promise<Blob | null> {
  if (typeof document === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    const video = document.createElement('video');
    const url = URL.createObjectURL(source);
    const finish = (picture: Blob | null) => {
      clearTimeout(timer);
      video.onloadeddata = video.onseeked = video.onerror = null;
      video.removeAttribute('src');
      video.load();
      URL.revokeObjectURL(url);
      resolve(picture);
    };
    const timer = setTimeout(() => finish(null), PREVIEW_TIMEOUT_MS);
    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';
    video.onerror = () => finish(null);
    // Not the very first picture, which is often black.
    video.onloadeddata = () => {
      video.currentTime = Number.isFinite(video.duration) ? Math.min(1, video.duration / 2) : 0.1;
    };
    video.onseeked = () => {
      const { videoWidth, videoHeight } = video;
      const canvas = document.createElement('canvas');
      canvas.width = Math.min(PREVIEW_WIDTH, videoWidth);
      canvas.height = videoWidth > 0 ? Math.round((videoHeight * canvas.width) / videoWidth) : 0;
      const context = canvas.getContext('2d');
      if (!context || canvas.height === 0) {
        finish(null);
        return;
      }
      context.drawImage(video, 0, 0, canvas.width, canvas.height);
      canvas.toBlob(finish, 'image/jpeg', 0.8);
    };
    video.src = url;
  });
}
