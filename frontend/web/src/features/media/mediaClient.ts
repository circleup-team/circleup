import {
  MediaApiError,
  type AlbumDto,
  type DownloadUrlResponse,
  type PhotoDto,
  type StorageUsageDto,
  type UploadUrlResponse,
} from './types.ts';

export type AuthorizedFetch = (pathOrUrl: string, init?: RequestInit) => Promise<Response>;

function resolveV1Base(apiBaseUrl: string): string {
  const trimmed = apiBaseUrl.trim().replace(/\/+$/, '');
  return /\/api\/v1$/i.test(trimmed) ? trimmed : `${trimmed}/api/v1`;
}

async function parseJsonOrThrow<T>(response: Response, fallbackMessage: string): Promise<T> {
  if (response.ok) {
    if (response.status === 204) return undefined as T;
    return (await response.json()) as T;
  }
  let message = fallbackMessage;
  try {
    const body = (await response.json()) as { message?: string };
    if (body?.message) message = body.message;
  } catch {
    // ignore parse failure
  }
  throw new MediaApiError(response.status, message);
}

export function createMediaClient(authorizedFetch: AuthorizedFetch, apiBaseUrl: string) {
  const base = resolveV1Base(apiBaseUrl);

  return {
    async listFolders(groupId: string): Promise<{ items: AlbumDto[]; total: number }> {
      const res = await authorizedFetch(`${base}/groups/${encodeURIComponent(groupId)}/albums`);
      return parseJsonOrThrow(res, 'Failed to load folders.');
    },

    async createFolder(
      groupId: string,
      payload: { name: string; description?: string | null },
    ): Promise<AlbumDto> {
      const res = await authorizedFetch(`${base}/groups/${encodeURIComponent(groupId)}/albums`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      return parseJsonOrThrow(res, 'Failed to create folder.');
    },

    async getStorageUsage(groupId: string): Promise<StorageUsageDto> {
      const res = await authorizedFetch(`${base}/groups/${encodeURIComponent(groupId)}/storage`);
      return parseJsonOrThrow(res, 'Failed to load storage usage.');
    },

    async listFolderPhotos(folderId: string): Promise<{ items: PhotoDto[]; total: number }> {
      const res = await authorizedFetch(`${base}/albums/${encodeURIComponent(folderId)}/photos`);
      return parseJsonOrThrow(res, 'Failed to load photos.');
    },

    async createUploadUrl(
      groupId: string,
      payload: { albumId: string; contentType: string; sizeBytes: number },
    ): Promise<UploadUrlResponse> {
      const res = await authorizedFetch(
        `${base}/groups/${encodeURIComponent(groupId)}/photos/upload-url`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        },
      );
      return parseJsonOrThrow(res, 'Failed to get upload URL.');
    },

    async confirmUpload(
      groupId: string,
      payload: { albumId: string; objectKey: string; contentType: string; fileName?: string },
    ): Promise<PhotoDto> {
      const res = await authorizedFetch(
        `${base}/groups/${encodeURIComponent(groupId)}/photos/confirm`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        },
      );
      return parseJsonOrThrow(res, 'Failed to confirm uploaded photo.');
    },

    async getDownloadUrl(photoId: string): Promise<DownloadUrlResponse> {
      const res = await authorizedFetch(
        `${base}/photos/${encodeURIComponent(photoId)}/download-url`,
      );
      return parseJsonOrThrow(res, 'Failed to load photo download URL.');
    },

    async deletePhoto(photoId: string): Promise<{ deleted: boolean }> {
      const res = await authorizedFetch(`${base}/photos/${encodeURIComponent(photoId)}`, {
        method: 'DELETE',
      });
      return parseJsonOrThrow(res, 'Failed to delete photo.');
    },
  };
}

// Uses XMLHttpRequest so the UI can show real 0-100% upload progress.
export function uploadFileWithProgress(
  uploadUrl: string,
  file: File,
  onProgress: (percent: number) => void,
  contentType?: string,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', uploadUrl);
    xhr.setRequestHeader('Content-Type', contentType || file.type || 'application/octet-stream');

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) {
        onProgress(Math.min(100, Math.round((event.loaded / event.total) * 100)));
      }
    };

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        onProgress(100);
        resolve();
      } else {
        reject(new Error(`Upload failed with status ${xhr.status}`));
      }
    };

    xhr.onerror = () => reject(new Error('Network error while uploading file.'));
    xhr.send(file);
  });
}
