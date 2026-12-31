export type FolderItemKind = 'PHOTO' | 'VIDEO' | 'FILE';

const PHOTO_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);
const VIDEO_MIMES = new Set(['video/mp4', 'video/webm']);

const EXTENSION_TO_MIME: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
  mp4: 'video/mp4',
  webm: 'video/webm',
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  ogg: 'audio/ogg',
  wav: 'audio/wav',
  pdf: 'application/pdf',
  txt: 'text/plain',
  csv: 'text/csv',
  md: 'text/markdown',
  json: 'application/json',
  zip: 'application/zip',
  gz: 'application/gzip',
  '7z': 'application/x-7z-compressed',
  rar: 'application/x-rar-compressed',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt: 'application/vnd.ms-powerpoint',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
};

export const FOLDER_MEDIA_ACCEPT = 'image/jpeg,image/png,image/webp,image/gif,video/mp4,video/webm,.mp4,.webm';
export const FOLDER_FILE_ACCEPT =
  '.pdf,.txt,.csv,.md,.json,.zip,.gz,.7z,.rar,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.mp3,.m4a,.ogg,.wav,.mp4,.webm,.jpg,.jpeg,.png,.webp,.gif';

function baseMime(raw: string | null | undefined): string {
  return String(raw ?? '').split(';')[0].trim().toLowerCase();
}

function fileExtension(name: string | null | undefined): string {
  const value = String(name ?? '').trim();
  const dot = value.lastIndexOf('.');
  if (dot <= 0 || dot === value.length - 1) return '';
  return value.slice(dot + 1).toLowerCase();
}

export function resolveFolderUploadContentType(file: Pick<File, 'type' | 'name'>): string {
  const mime = baseMime(file.type);
  if (mime && mime !== 'application/octet-stream') return mime;
  return EXTENSION_TO_MIME[fileExtension(file.name)] ?? (mime || 'application/octet-stream');
}

export function folderItemKind(item: { contentType?: string | null; objectKey?: string | null; fileName?: string | null }): FolderItemKind {
  const mime = baseMime(item.contentType);
  if (PHOTO_MIMES.has(mime)) return 'PHOTO';
  if (VIDEO_MIMES.has(mime)) return 'VIDEO';
  const ext = fileExtension(item.fileName || item.objectKey);
  if (ext === 'mp4' || ext === 'webm') return 'VIDEO';
  if (['jpg', 'jpeg', 'png', 'webp', 'gif'].includes(ext)) return 'PHOTO';
  return 'FILE';
}

export function folderItemDisplayName(item: { fileName?: string | null; objectKey: string }): string {
  const cleaned = item.fileName?.trim();
  if (cleaned) return cleaned;
  const parts = item.objectKey.split('/');
  return parts[parts.length - 1] || item.objectKey;
}

export function folderItemBadgeLabel(item: { contentType?: string | null; objectKey: string; fileName?: string | null }): string {
  const ext = fileExtension(item.fileName || item.objectKey);
  if (ext) return ext.toUpperCase().slice(0, 6);
  const mime = baseMime(item.contentType);
  const slash = mime.indexOf('/');
  return (slash >= 0 ? mime.slice(slash + 1) : mime || 'FILE').toUpperCase().slice(0, 6);
}
