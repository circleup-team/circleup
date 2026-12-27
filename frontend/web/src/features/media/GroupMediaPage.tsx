import { useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  Icon,
  Modal,
  Spinner,
  useToast,
} from '../../components/ui/index.ts';
import { useAuth } from '../../shared/auth/index.ts';
import { SectionHeader } from '../groups/GroupHeader.tsx';
import { CreateFolderModal } from './CreateFolderModal.tsx';
import {
  FOLDER_FILE_ACCEPT,
  FOLDER_MEDIA_ACCEPT,
  folderItemBadgeLabel,
  folderItemDisplayName,
  folderItemKind,
  resolveFolderUploadContentType,
} from './folderItemType.ts';
import { createMediaClient, uploadFileWithProgress } from './mediaClient.ts';
import { formatBytes } from './formatBytes.ts';
import type { AlbumDto, PhotoDto, StorageUsageDto } from './types.ts';
import '../groups/groupPage.css';
import './media.css';

export interface GroupMediaPageProps {
  /** The group or personal chat. */
  groupId: string;
  onBack?: () => void;
}

const STORAGE_SOFT_CAP_BYTES = 100 * 1024 * 1024; // 100 MB visual meter baseline

export function GroupMediaPage({ groupId, onBack }: GroupMediaPageProps) {
  const { authorizedFetch, apiBaseUrl, user } = useAuth();
  const { showToast } = useToast();
  const client = useMemo(
    () => createMediaClient(authorizedFetch, apiBaseUrl),
    [authorizedFetch, apiBaseUrl],
  );

  const [folders, setFolders] = useState<AlbumDto[]>([]);
  const [selectedFolderId, setSelectedFolderId] = useState<string | null>(null);
  const [photos, setPhotos] = useState<PhotoDto[]>([]);
  const [storage, setStorage] = useState<StorageUsageDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [photosLoading, setPhotosLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [createOpen, setCreateOpen] = useState(false);

  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [viewerPhoto, setViewerPhoto] = useState<PhotoDto | null>(null);
  const [viewerUrl, setViewerUrl] = useState<string | null>(null);
  const [viewerLoading, setViewerLoading] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);

  const selectedFolder = folders.find((f) => f.id === selectedFolderId) ?? null;

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [foldersRes, usageRes] = await Promise.all([
          client.listFolders(groupId),
          client.getStorageUsage(groupId),
        ]);
        if (cancelled) return;
        setFolders(foldersRes.items);
        setStorage(usageRes);
        setSelectedFolderId((prev) =>
          prev && foldersRes.items.some((f) => f.id === prev)
            ? prev
            : (foldersRes.items[0]?.id ?? null),
        );
        setError(null);
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Unable to load the folders.');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [client, groupId, reloadNonce]);

  useEffect(() => {
    if (!selectedFolderId) {
      return;
    }
    let cancelled = false;
    (async () => {
      setPhotosLoading(true);
      try {
        const res = await client.listFolderPhotos(selectedFolderId);
        if (!cancelled) setPhotos(res.items);
      } catch (err) {
        if (!cancelled) {
          showToast({
            tone: 'danger',
            title: 'Could not load photos',
            message: err instanceof Error ? err.message : 'Failed to list folder photos.',
          });
        }
      } finally {
        if (!cancelled) setPhotosLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [client, selectedFolderId, reloadNonce, showToast]);

  async function handleFileUpload(file: File | undefined) {
    if (!file || !selectedFolderId) return;
    setUploadProgress(0);
    try {
      const contentType = resolveFolderUploadContentType(file);
      const presigned = await client.createUploadUrl(groupId, {
        albumId: selectedFolderId,
        contentType,
        sizeBytes: file.size,
      });
      await uploadFileWithProgress(presigned.uploadUrl, file, setUploadProgress, presigned.contentType);
      await client.confirmUpload(groupId, {
        albumId: selectedFolderId,
        objectKey: presigned.objectKey,
        contentType: presigned.contentType,
        fileName: file.name,
      });
      const kind = folderItemKind({ contentType: presigned.contentType, fileName: file.name });
      const label = kind === 'VIDEO' ? 'Video uploaded' : kind === 'PHOTO' ? 'Photo uploaded' : 'File uploaded';
      showToast({ tone: 'success', title: label, message: file.name });
      setReloadNonce((n) => n + 1);
    } catch (err) {
      showToast({
        tone: 'danger',
        title: 'Upload failed',
        message: err instanceof Error ? err.message : 'Unable to upload file.',
      });
    } finally {
      setUploadProgress(null);
    }
  }

  async function handleOpenPhoto(photo: PhotoDto) {
    setViewerPhoto(photo);
    setViewerUrl(photo.thumbnailUrl ?? null);
    setViewerLoading(true);
    try {
      const res = await client.getDownloadUrl(photo.id);
      setViewerUrl(res.downloadUrl);
    } catch {
      // keep thumbnail fallback if download URL fails
    } finally {
      setViewerLoading(false);
    }
  }

  async function handleDeletePhoto(photo: PhotoDto) {
    try {
      await client.deletePhoto(photo.id);
      setViewerPhoto(null);
      setViewerUrl(null);
      setReloadNonce((n) => n + 1);
      showToast({ tone: 'success', title: 'Item deleted', message: 'Removed from folder.' });
    } catch (err) {
      showToast({
        tone: 'danger',
        title: 'Delete failed',
        message: err instanceof Error ? err.message : 'Could not delete photo.',
      });
    }
  }

  const header = (
    <SectionHeader
      title="Folders"
      groupName=""
      onBack={onBack ?? (() => window.history.back())}
    />
  );

  if (loading) {
    return (
      <div className="cu-group-page">
        <div className="cu-group-main">
          {header}
          <div className="cu-page-scroll">
            <div className="cu-page-inner">
              <Card>
                <Spinner size="md" label="Loading folders..." />
              </Card>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="cu-group-page">
        <div className="cu-group-main">
          {header}
          <div className="cu-page-scroll">
            <div className="cu-page-inner">
              <Card title="Folders unavailable">
                <Alert tone="danger" title="Could not load folders">
                  {error}
                </Alert>
              </Card>
            </div>
          </div>
        </div>
      </div>
    );
  }

  const visiblePhotos = selectedFolderId ? photos : [];
  const usedBytes = storage?.totalBytes ?? 0;
  const meterPercent = Math.min(100, Math.round((usedBytes / STORAGE_SOFT_CAP_BYTES) * 100));

  return (
    <div className="cu-group-page">
      <div className="cu-group-main">
        {header}
        <div className="cu-page-scroll">
          <div className="cu-page-inner">
            <div className="media-page">
      <Card
        title="Storage"
        actions={
          <div className="media-header-actions">
            <Button size="sm" onClick={() => setCreateOpen(true)}>
              New folder
            </Button>
          </div>
        }
      >
        <div className="media-storage-row">
          <span>
            Storage used: <strong>{formatBytes(usedBytes)}</strong> ({storage?.itemCount ?? 0} items
            across {storage?.albumCount ?? 0} folders)
          </span>
          <Badge tone="neutral">{meterPercent}% of 100 MB view</Badge>
        </div>
        <div className="media-progress-track" aria-label="Storage usage">
          <div className="media-progress-fill" style={{ width: `${meterPercent}%` }} />
        </div>
      </Card>

      <Card title="Folders">
        {folders.length === 0 ? (
          <EmptyState
            title="No folders yet"
            description="Create a folder to store photos, videos, and files."
            action={<Button onClick={() => setCreateOpen(true)}>Create folder</Button>}
          />
        ) : (
          <div className="media-folders-grid">
            {folders.map((folder) => (
              <button
                key={folder.id}
                type="button"
                className="media-folder-card"
                data-selected={folder.id === selectedFolderId}
                onClick={() => setSelectedFolderId(folder.id)}
              >
                <span className="media-folder-title">{folder.name}</span>
                {folder.description ? (
                  <span className="media-folder-desc">{folder.description}</span>
                ) : null}
                <Badge tone="neutral">{folder.itemCount} {folder.itemCount === 1 ? 'item' : 'items'}</Badge>
              </button>
            ))}
          </div>
        )}
      </Card>

      {selectedFolder ? (
        <Card title={selectedFolder.name}>
          <div className="media-upload-bar">
            <div className="media-upload-controls">
              <label className="media-picker media-picker-media">
                Photo / video
                <input
                  type="file"
                  accept={FOLDER_MEDIA_ACCEPT}
                  disabled={uploadProgress !== null}
                  onChange={(e) => {
                    const chosen = e.target.files?.[0];
                    e.target.value = '';
                    void handleFileUpload(chosen);
                  }}
                />
              </label>
              <label className="media-picker media-picker-file">
                File
                <input
                  type="file"
                  accept={FOLDER_FILE_ACCEPT}
                  disabled={uploadProgress !== null}
                  onChange={(e) => {
                    const chosen = e.target.files?.[0];
                    e.target.value = '';
                    void handleFileUpload(chosen);
                  }}
                />
              </label>
              <label className="media-picker media-picker-camera">
                Take photo
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  capture="environment"
                  disabled={uploadProgress !== null}
                  onChange={(e) => {
                    const chosen = e.target.files?.[0];
                    e.target.value = '';
                    void handleFileUpload(chosen);
                  }}
                />
              </label>
              {uploadProgress !== null ? <Badge tone="neutral">Uploading {uploadProgress}%</Badge> : null}
            </div>
            {uploadProgress !== null ? (
              <div className="media-progress-track" aria-label="Upload progress">
                <div className="media-progress-fill" style={{ width: `${uploadProgress}%` }} />
              </div>
            ) : null}
          </div>

          {photosLoading ? (
            <Spinner size="sm" label="Loading items..." />
          ) : visiblePhotos.length === 0 ? (
            <EmptyState
              title="Folder is empty"
              description="Upload photos, videos, or files above."
            />
          ) : (
            <div className="media-photos-grid">
              {visiblePhotos.map((item) => {
                const kind = folderItemKind(item);
                const name = folderItemDisplayName(item);
                const badge = folderItemBadgeLabel(item);
                return (
                  <button
                    key={item.id}
                    type="button"
                    className="media-photo-tile"
                    onClick={() => void handleOpenPhoto(item)}
                  >
                    {kind === 'PHOTO' && item.thumbnailUrl ? (
                      <img
                        className="media-photo-thumb"
                        src={item.thumbnailUrl}
                        alt={name}
                        loading="lazy"
                      />
                    ) : kind === 'PHOTO' ? (
                      <div className="media-photo-placeholder">
                        <Icon name="image" size={28} />
                      </div>
                    ) : (
                      <div className="media-item-placeholder">
                        <Icon name={kind === 'VIDEO' ? 'video' : 'file'} size={30} />
                        <Badge tone="neutral">{badge}</Badge>
                      </div>
                    )}
                    <span className="media-item-name" title={name}>
                      {name}
                    </span>
                    <Badge tone="neutral">{formatBytes(item.sizeBytes)}</Badge>
                  </button>
                );
              })}
            </div>
          )}
        </Card>
      ) : null}

      <CreateFolderModal
        open={createOpen}
        groupId={groupId}
        onClose={() => setCreateOpen(false)}
        onCreated={(created) => {
          setSelectedFolderId(created.id);
          setReloadNonce((n) => n + 1);
        }}
      />

      <Modal
        open={Boolean(viewerPhoto)}
        title={viewerPhoto ? folderItemDisplayName(viewerPhoto) : 'Item Viewer'}
        size="lg"
        onClose={() => {
          setViewerPhoto(null);
          setViewerUrl(null);
        }}
      >
        {viewerPhoto ? (() => {
          const kind = folderItemKind(viewerPhoto);
          const name = folderItemDisplayName(viewerPhoto);
          const badge = folderItemBadgeLabel(viewerPhoto);
          return (
            <div>
              {viewerLoading && !viewerUrl ? (
                <Spinner size="md" label="Loading item..." />
              ) : viewerUrl ? (
                kind === 'VIDEO' ? (
                  <video
                    className="media-viewer-video"
                    src={viewerUrl}
                    controls
                    playsInline
                    autoPlay
                    preload="metadata"
                    aria-label={name}
                  />
                ) : kind === 'PHOTO' ? (
                  <img className="media-viewer-img" src={viewerUrl} alt={name} />
                ) : (
                  <div className="media-viewer-file">
                    <Icon name="file" size={44} />
                    <strong>{name}</strong>
                    <Badge tone="neutral">{badge}</Badge>
                  </div>
                )
              ) : (
                <Alert tone="warning" title="Preview unavailable">
                  Could not generate a download URL for this item.
                </Alert>
              )}
              <div className="media-viewer-meta">
                <span>
                  {viewerPhoto.contentType} • {formatBytes(viewerPhoto.sizeBytes)}
                </span>
                <div className="media-header-actions">
                  {viewerUrl ? (
                    <a href={viewerUrl} target="_blank" rel="noreferrer" download={name}>
                      <Button variant="secondary" size="sm">
                        Download
                      </Button>
                    </a>
                  ) : null}
                  {user && (user.id === viewerPhoto.uploadedBy || user.role === 'ADMIN') ? (
                    <Button
                      variant="danger"
                      size="sm"
                      onClick={() => void handleDeletePhoto(viewerPhoto)}
                    >
                      Delete
                    </Button>
                  ) : null}
                </div>
              </div>
            </div>
          );
        })() : null}
      </Modal>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
