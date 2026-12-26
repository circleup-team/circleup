export interface AlbumDto {
  id: string;
  groupId: string;
  name: string;
  description: string | null;
  createdBy: string;
  eventId: string | null;
  itemCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface PhotoDto {
  id: string;
  albumId: string;
  groupId: string;
  uploadedBy: string;
  objectKey: string;
  thumbnailKey: string | null;
  thumbnailUrl?: string | null;
  fileName?: string | null;
  contentType: string;
  sizeBytes: number;
  createdAt: string;
}

export interface StorageUsageDto {
  groupId: string;
  albumCount: number;
  itemCount: number;
  totalBytes: number;
}

export interface UploadUrlResponse {
  mediaId: string;
  albumId: string;
  groupId: string;
  objectKey: string;
  fileName?: string | null;
  contentType: string;
  uploadUrl: string;
  expiresInSeconds: number;
}

export interface DownloadUrlResponse {
  photoId: string;
  albumId: string;
  groupId: string;
  objectKey: string;
  fileName?: string | null;
  contentType: string;
  sizeBytes: number;
  downloadUrl: string;
  thumbnailUrl: string | null;
  expiresInSeconds: number;
}

export class MediaApiError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = 'MediaApiError';
    this.status = status;
  }
}
