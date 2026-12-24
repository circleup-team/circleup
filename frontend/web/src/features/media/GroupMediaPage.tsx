import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  Input,
  Modal,
  Spinner,
  useToast,
} from '../../components/ui/index.ts';
import { useAuth } from '../../shared/auth/index.ts';
import { createMediaClient, uploadFileWithProgress } from './mediaClient.ts';
import type { AlbumDto, PhotoDto, StorageUsageDto } from './types.ts';
import './media.css';

export interface GroupMediaPageProps {
  groupId: string;
  onBackToGroup: () => void;
}

const STORAGE_SOFT_CAP_BYTES = 100 * 1024 * 1024; // 100 MB visual meter baseline

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function GroupMediaPage({ groupId, onBackToGroup }: GroupMediaPageProps) {
  const { authorizedFetch, apiBaseUrl, user } = useAuth();
  const { showToast } = useToast();
  const client = useMemo(
    () => createMediaClient(authorizedFetch, apiBaseUrl),
    [authorizedFetch, apiBaseUrl],
  );

  const [albums, setAlbums] = useState<AlbumDto[]>([]);
  const [selectedAlbumId, setSelectedAlbumId] = useState<string | null>(null);
  const [photos, setPhotos] = useState<PhotoDto[]>([]);
  const [storage, setStorage] = useState<StorageUsageDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [photosLoading, setPhotosLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [createOpen, setCreateOpen] = useState(false);
  const [albumName, setAlbumName] = useState('');
  const [albumDesc, setAlbumDesc] = useState('');
  const [creating, setCreating] = useState(false);

  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [viewerPhoto, setViewerPhoto] = useState<PhotoDto | null>(null);
  const [viewerUrl, setViewerUrl] = useState<string | null>(null);
  const [viewerLoading, setViewerLoading] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);

  const selectedAlbum = albums.find((a) => a.id === selectedAlbumId) ?? null;

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [albumsRes, usageRes] = await Promise.all([
          client.listAlbums(groupId),
          client.getStorageUsage(groupId),
        ]);
        if (cancelled) return;
        setAlbums(albumsRes.items);
        setStorage(usageRes);
        setSelectedAlbumId((prev) =>
          prev && albumsRes.items.some((a) => a.id === prev)
            ? prev
            : (albumsRes.items[0]?.id ?? null),
        );
        setError(null);
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Unable to load group media.');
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
    if (!selectedAlbumId) {
      return;
    }
    let cancelled = false;
    (async () => {
      setPhotosLoading(true);
      try {
        const res = await client.listAlbumPhotos(selectedAlbumId);
        if (!cancelled) setPhotos(res.items);
      } catch (err) {
        if (!cancelled) {
          showToast({
            tone: 'danger',
            title: 'Could not load photos',
            message: err instanceof Error ? err.message : 'Failed to list album photos.',
          });
        }
      } finally {
        if (!cancelled) setPhotosLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [client, selectedAlbumId, reloadNonce, showToast]);

  async function handleCreateAlbum(event: FormEvent) {
    event.preventDefault();
    if (!albumName.trim()) return;
    setCreating(true);
    try {
      const created = await client.createAlbum(groupId, {
        name: albumName.trim(),
        description: albumDesc.trim() || null,
      });
      setCreateOpen(false);
      setAlbumName('');
      setAlbumDesc('');
      setSelectedAlbumId(created.id);
      setReloadNonce((n) => n + 1);
      showToast({ tone: 'success', title: 'Album created', message: created.name });
    } catch (err) {
      showToast({
        tone: 'danger',
        title: 'Create album failed',
        message: err instanceof Error ? err.message : 'Could not create album.',
      });
    } finally {
      setCreating(false);
    }
  }

  async function handleFileUpload(file: File | undefined) {
    if (!file || !selectedAlbumId) return;
    setUploadProgress(0);
    try {
      const presigned = await client.createUploadUrl(groupId, {
        albumId: selectedAlbumId,
        contentType: file.type || 'image/jpeg',
        sizeBytes: file.size,
      });
      await uploadFileWithProgress(presigned.uploadUrl, file, setUploadProgress);
      await client.confirmUpload(groupId, {
        albumId: selectedAlbumId,
        objectKey: presigned.objectKey,
        contentType: presigned.contentType,
      });
      showToast({ tone: 'success', title: 'Photo uploaded', message: file.name });
      setReloadNonce((n) => n + 1);
    } catch (err) {
      showToast({
        tone: 'danger',
        title: 'Upload failed',
        message: err instanceof Error ? err.message : 'Unable to upload photo.',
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
      showToast({ tone: 'success', title: 'Photo deleted', message: 'Removed from album.' });
    } catch (err) {
      showToast({
        tone: 'danger',
        title: 'Delete failed',
        message: err instanceof Error ? err.message : 'Could not delete photo.',
      });
    }
  }

  if (loading) {
    return (
      <Card>
        <Spinner size="md" label="Loading group media..." />
      </Card>
    );
  }

  if (error) {
    return (
      <Card
        title="Media unavailable"
        actions={
          <Button variant="secondary" size="sm" onClick={onBackToGroup}>
            Back to group
          </Button>
        }
      >
        <Alert tone="danger" title="Could not load media">
          {error}
        </Alert>
      </Card>
    );
  }

  const visiblePhotos = selectedAlbumId ? photos : [];
  const usedBytes = storage?.totalBytes ?? 0;
  const meterPercent = Math.min(100, Math.round((usedBytes / STORAGE_SOFT_CAP_BYTES) * 100));

  return (
    <div className="media-page">
      <Card
        title="Group Media & Storage"
        actions={
          <div className="media-header-actions">
            <Button variant="secondary" size="sm" onClick={onBackToGroup}>
              Back to group
            </Button>
            <Button size="sm" onClick={() => setCreateOpen(true)}>
              New album
            </Button>
          </div>
        }
      >
        <div className="media-storage-row">
          <span>
            Storage used: <strong>{formatBytes(usedBytes)}</strong> ({storage?.itemCount ?? 0} photos
            across {storage?.albumCount ?? 0} albums)
          </span>
          <Badge tone="neutral">{meterPercent}% of 100 MB view</Badge>
        </div>
        <div className="media-progress-track" aria-label="Group storage usage">
          <div className="media-progress-fill" style={{ width: `${meterPercent}%` }} />
        </div>
      </Card>

      <Card title="Albums">
        {albums.length === 0 ? (
          <EmptyState
            title="No albums yet"
            description="Create an album to start uploading group photos."
            action={<Button onClick={() => setCreateOpen(true)}>Create album</Button>}
          />
        ) : (
          <div className="media-albums-grid">
            {albums.map((album) => (
              <button
                key={album.id}
                type="button"
                className="media-album-card"
                data-selected={album.id === selectedAlbumId}
                onClick={() => setSelectedAlbumId(album.id)}
              >
                <span className="media-album-title">{album.name}</span>
                {album.description ? (
                  <span className="media-album-desc">{album.description}</span>
                ) : null}
                <Badge tone="neutral">{album.itemCount} photos</Badge>
              </button>
            ))}
          </div>
        )}
      </Card>

      {selectedAlbum ? (
        <Card title={`Photos — ${selectedAlbum.name}`}>
          <div className="media-upload-bar">
            <div className="media-upload-controls">
              {(['gallery', 'camera'] as const).map((source) => (
                <label key={source} className={`media-picker media-picker-${source}`}>
                  {source === 'camera' ? 'Take photo' : 'Choose photo'}
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    capture={source === 'camera' ? 'environment' : undefined}
                    disabled={uploadProgress !== null}
                    onChange={(e) => {
                      const chosen = e.target.files?.[0];
                      e.target.value = '';
                      void handleFileUpload(chosen);
                    }}
                  />
                </label>
              ))}
              {uploadProgress !== null ? <Badge tone="neutral">Uploading {uploadProgress}%</Badge> : null}
            </div>
            {uploadProgress !== null ? (
              <div className="media-progress-track" aria-label="Upload progress">
                <div className="media-progress-fill" style={{ width: `${uploadProgress}%` }} />
              </div>
            ) : null}
          </div>

          {photosLoading ? (
            <Spinner size="sm" label="Loading photos..." />
          ) : visiblePhotos.length === 0 ? (
            <EmptyState
              title="Album is empty"
              description="Choose a JPEG, PNG, or WebP photo above to upload."
            />
          ) : (
            <div className="media-photos-grid">
              {visiblePhotos.map((photo) => (
                <button
                  key={photo.id}
                  type="button"
                  className="media-photo-tile"
                  onClick={() => void handleOpenPhoto(photo)}
                >
                  {photo.thumbnailUrl ? (
                    <img
                      className="media-photo-thumb"
                      src={photo.thumbnailUrl}
                      alt={photo.objectKey}
                      loading="lazy"
                    />
                  ) : (
                    <div className="media-photo-placeholder">No preview</div>
                  )}
                  <Badge tone="neutral">{formatBytes(photo.sizeBytes)}</Badge>
                </button>
              ))}
            </div>
          )}
        </Card>
      ) : null}

      <Modal open={createOpen} title="Create Album" onClose={() => setCreateOpen(false)}>
        <form className="media-form" onSubmit={handleCreateAlbum}>
          <Input
            label="Album name"
            value={albumName}
            onChange={(e) => setAlbumName(e.target.value)}
            required
          />
          <Input
            label="Description (optional)"
            value={albumDesc}
            onChange={(e) => setAlbumDesc(e.target.value)}
          />
          <Button type="submit" disabled={creating}>
            {creating ? 'Creating...' : 'Create album'}
          </Button>
        </form>
      </Modal>

      <Modal
        open={Boolean(viewerPhoto)}
        title="Photo Viewer"
        size="lg"
        onClose={() => {
          setViewerPhoto(null);
          setViewerUrl(null);
        }}
      >
        {viewerPhoto ? (
          <div>
            {viewerLoading && !viewerUrl ? (
              <Spinner size="md" label="Loading photo..." />
            ) : viewerUrl ? (
              <img className="media-viewer-img" src={viewerUrl} alt={viewerPhoto.objectKey} />
            ) : (
              <Alert tone="warning" title="Preview unavailable">
                Could not generate a download URL for this photo.
              </Alert>
            )}
            <div className="media-viewer-meta">
              <span>
                {viewerPhoto.contentType} • {formatBytes(viewerPhoto.sizeBytes)}
              </span>
              <div className="media-header-actions">
                {viewerUrl ? (
                  <a href={viewerUrl} target="_blank" rel="noreferrer">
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
                    Delete photo
                  </Button>
                ) : null}
              </div>
            </div>
          </div>
        ) : null}
      </Modal>
    </div>
  );
}
