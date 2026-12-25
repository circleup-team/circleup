import { useEffect, useState } from 'react';
import { Button, Icon, Modal } from '../../components/ui/index.ts';
import { useAuth } from '../../shared/auth/index.ts';
import { formatFileSize } from './chatLogic.ts';
import type { ChatAttachmentDto } from './types.ts';

function resolveMediaUrl(apiBaseUrl: string, path: string): string {
  if (/^https?:\/\//i.test(path)) return path;
  const origin = apiBaseUrl.trim().replace(/\/+$/, '').replace(/\/api\/v1$/i, '');
  return `${origin}${path.startsWith('/') ? '' : '/'}${path}`;
}

/**
 * Loads an authenticated photo or file from Media Service (APISIX) using the bearer token,
 * creating an object URL that is revoked on unmount.
 */
function useAuthedObjectUrl(path: string | null | undefined) {
  const { authorizedFetch, apiBaseUrl } = useAuth();
  const [state, setState] = useState<{ url: string | null; error: boolean; loading: boolean }>({
    url: null,
    error: false,
    loading: Boolean(path),
  });

  useEffect(() => {
    if (!path) {
      setState({ url: null, error: false, loading: false });
      return;
    }
    let cancelled = false;
    let objectUrl: string | null = null;
    setState({ url: null, error: false, loading: true });

    authorizedFetch(resolveMediaUrl(apiBaseUrl, path))
      .then(async (response) => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const blob = await response.blob();
        if (cancelled) return;
        objectUrl = URL.createObjectURL(blob);
        setState({ url: objectUrl, error: false, loading: false });
      })
      .catch(() => {
        if (!cancelled) setState({ url: null, error: true, loading: false });
      });

    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [authorizedFetch, apiBaseUrl, path]);

  return state;
}

export function ChatAttachmentView({ attachment }: { attachment: ChatAttachmentDto }) {
  const { authorizedFetch, apiBaseUrl } = useAuth();
  const [viewerOpen, setViewerOpen] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState<string | null>(null);

  const isImage = attachment.kind === 'IMAGE';
  const previewPath = isImage ? (attachment.thumbnailUrl || attachment.url) : null;
  const preview = useAuthedObjectUrl(previewPath);
  const full = useAuthedObjectUrl(isImage && viewerOpen ? attachment.url : null);

  async function downloadFile() {
    if (downloading) return;
    setDownloading(true);
    setDownloadError(null);
    try {
      const response = await authorizedFetch(resolveMediaUrl(apiBaseUrl, attachment.url));
      if (!response.ok) throw new Error('Unable to download file.');
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = attachment.fileName || 'download';
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      setDownloadError('Download failed');
    } finally {
      setDownloading(false);
    }
  }

  if (isImage) {
    return (
      <>
        <div className="cu-chat-photo">
          {preview.loading && <div className="cu-chat-photo-placeholder">Loading photo…</div>}
          {!preview.loading && preview.error && (
            <div className="cu-chat-photo-placeholder">Photo unavailable</div>
          )}
          {!preview.loading && preview.url && (
            <button
              type="button"
              className="cu-chat-photo-btn"
              aria-label={`Open photo ${attachment.fileName}`}
              onClick={() => setViewerOpen(true)}
            >
              <img src={preview.url} alt={attachment.fileName || 'Chat photo'} />
            </button>
          )}
        </div>
        <Modal
          open={viewerOpen}
          onClose={() => setViewerOpen(false)}
          title={attachment.fileName || 'Photo'}
          subtitle={formatFileSize(attachment.sizeBytes)}
          size="lg"
          footer={
            <Button variant="secondary" size="sm" loading={downloading} onClick={() => void downloadFile()}>
              <Icon name="download" size={16} /> Download
            </Button>
          }
        >
          <div className="cu-chat-lightbox">
            {full.loading && <p className="cu-chat-hint">Loading full photo…</p>}
            {!full.loading && full.error && <p className="cu-chat-hint">Could not load photo.</p>}
            {!full.loading && full.url && <img src={full.url} alt={attachment.fileName || 'Chat photo'} />}
          </div>
        </Modal>
      </>
    );
  }

  return (
    <div className="cu-chat-file">
      <button
        type="button"
        className="cu-chat-file-btn"
        aria-label={`Download ${attachment.fileName}`}
        disabled={downloading}
        onClick={() => void downloadFile()}
      >
        <span className="cu-chat-file-icon" aria-hidden="true">
          <Icon name="file" size={22} />
        </span>
        <span className="cu-chat-file-meta">
          <strong title={attachment.fileName}>{attachment.fileName}</strong>
          <span>
            {formatFileSize(attachment.sizeBytes)}
            {downloadError ? ` · ${downloadError}` : downloading ? ' · Downloading…' : ''}
          </span>
        </span>
        <span className="cu-chat-file-dl" aria-hidden="true">
          <Icon name="download" size={18} />
        </span>
      </button>
    </div>
  );
}
