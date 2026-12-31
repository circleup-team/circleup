import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Button, Icon, Modal, type ModalProps } from '../../components/ui/index.ts';
import { useAuth } from '../../shared/auth/index.ts';
import { decryptMediaBytes } from '../e2ee/cryptoMedia.ts';
import { resolveChatApiRoot } from './chatClient.ts';
import { formatFileSize } from './chatLogic.ts';
import { resolveMediaUrl } from './mediaUrl.ts';
import type { ChatAttachmentDto } from './types.ts';
import {
  captureVideoFrame,
  normalizeVideoBlob,
  videoFormatLabel,
  videoMimeType,
  type InlineVideoMimeType,
} from './videoAttachment.ts';

interface DecryptSpec {
  keyB64: string;
  ivB64: string;
  sha256B64?: string | null;
  mimeType?: string;
}

async function decodeFetchedBlob(response: Response, decrypt?: DecryptSpec | null, videoMime?: InlineVideoMimeType | null): Promise<Blob> {
  if (decrypt) {
    const cipher = await response.arrayBuffer();
    const plain = await decryptMediaBytes(cipher, decrypt.keyB64, decrypt.ivB64, decrypt.sha256B64);
    const mime = videoMime || decrypt.mimeType || 'application/octet-stream';
    return new Blob([plain], { type: mime });
  }
  const raw = await response.blob();
  return videoMime ? normalizeVideoBlob(raw, videoMime) : raw;
}

/**
 * Loads an authenticated photo, video, or file from Media Service (APISIX) using the bearer token,
 * decrypting client-side when E2EE metadata is present, and revoking the object URL on unmount.
 */
function useAuthedObjectUrl(
  path: string | null | undefined,
  videoMime: InlineVideoMimeType | null = null,
  decrypt: DecryptSpec | null = null,
) {
  const { authorizedFetch, apiBaseUrl } = useAuth();
  const [state, setState] = useState<{ url: string | null; error: boolean; loading: boolean }>({
    url: null,
    error: false,
    loading: Boolean(path),
  });
  const keyB64 = decrypt?.keyB64 ?? null;
  const ivB64 = decrypt?.ivB64 ?? null;
  const sha256B64 = decrypt?.sha256B64 ?? null;
  const mimeType = decrypt?.mimeType ?? undefined;

  useEffect(() => {
    if (!path) {
      setState({ url: null, error: false, loading: false });
      return;
    }
    let cancelled = false;
    let objectUrl: string | null = null;
    setState({ url: null, error: false, loading: true });

    const spec = keyB64 && ivB64 ? { keyB64, ivB64, sha256B64, mimeType } : null;
    authorizedFetch(resolveMediaUrl(apiBaseUrl, path))
      .then(async (response) => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const blob = await decodeFetchedBlob(response, spec, videoMime);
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
  }, [authorizedFetch, apiBaseUrl, path, videoMime, keyB64, ivB64, sha256B64, mimeType]);

  return state;
}

/** Videos sent without a preview picture get one from the video itself, unless it is larger than the cap. */
const MAX_POSTER_DOWNLOAD_BYTES = 100 * 1024 * 1024;

/** The preview picture of a video, loaded once the message comes into view. */
function useVideoPoster(attachment: ChatAttachmentDto | null, mime: InlineVideoMimeType | null) {
  const { authorizedFetch, apiBaseUrl } = useAuth();
  const ref = useRef<HTMLDivElement | null>(null);
  const [seen, setSeen] = useState(false);
  const [poster, setPoster] = useState<string | null>(null);
  const url = attachment?.url;
  const small = attachment !== null && attachment.sizeBytes <= MAX_POSTER_DOWNLOAD_BYTES;

  useEffect(() => {
    if (!ref.current || !url) return undefined;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) setSeen(true);
      },
      { rootMargin: '200px' },
    );
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, [url]);

  useEffect(() => {
    if (!seen || !url || !mime) return undefined;
    let cancelled = false;
    let objectUrl: string | null = null;
    const load = async (path: string) => {
      const response = await authorizedFetch(resolveMediaUrl(apiBaseUrl, path));
      return response.ok ? response.blob() : null;
    };
    void (async () => {
      let picture = await load(`${url}/thumbnail`);
      if (!picture && small && !cancelled) {
        const video = await load(url);
        if (video && !cancelled) picture = await captureVideoFrame(normalizeVideoBlob(video, mime));
      }
      if (!picture || cancelled) return;
      objectUrl = URL.createObjectURL(picture);
      setPoster(objectUrl);
    })().catch(() => undefined); // Without a picture the video can still be played.
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [authorizedFetch, apiBaseUrl, seen, url, mime, small]);

  return { ref, poster };
}

/** A photo or video over the whole page: inside the chat, its header and message box would cover it. */
function ViewerModal(props: ModalProps) {
  return props.open && typeof document !== 'undefined' ? createPortal(<Modal {...props} />, document.body) : null;
}

export interface ChatAttachmentViewProps {
  attachment: ChatAttachmentDto;
  messageId?: string;
  groupId?: string;
  own?: boolean;
  caption?: string | null;
  onViewOnceOpened?: (messageId: string) => void;
}

export function ChatAttachmentView({
  attachment,
  messageId,
  groupId,
  own = false,
  caption = null,
  onViewOnceOpened,
}: ChatAttachmentViewProps) {
  const { authorizedFetch, apiBaseUrl } = useAuth();
  const [viewerOpen, setViewerOpen] = useState(false);
  const [videoActivated, setVideoActivated] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [viewOnceOpened, setViewOnceOpened] = useState(Boolean(attachment.viewedByMe));
  const [viewOnceState, setViewOnceState] = useState<{ url: string | null; loading: boolean; error: string | null }>({
    url: null,
    loading: false,
    error: null,
  });
  const inlineVideoRef = useRef<HTMLVideoElement | null>(null);
  const viewOnceUrlRef = useRef<string | null>(null);
  const viewOnceOpenRef = useRef(false);
  const viewOnceReqRef = useRef(0);

  const fullDecrypt: DecryptSpec | null =
    attachment.e2eeKeyB64 && attachment.e2eeIvB64
      ? {
          keyB64: attachment.e2eeKeyB64,
          ivB64: attachment.e2eeIvB64,
          sha256B64: attachment.e2eeSha256B64,
          mimeType: attachment.contentType,
        }
      : null;
  const thumbDecrypt: DecryptSpec | null =
    attachment.e2eeKeyB64 && attachment.e2eeThumbIvB64
      ? { keyB64: attachment.e2eeKeyB64, ivB64: attachment.e2eeThumbIvB64, mimeType: 'image/jpeg' }
      : null;
  const isViewOnce = Boolean(attachment.viewOnce);
  const isImage = attachment.kind === 'IMAGE';
  const playableVideoMime = videoMimeType(attachment);
  const useThumb = Boolean(isImage && !isViewOnce && attachment.thumbnailUrl && (!fullDecrypt || thumbDecrypt));
  const previewPath = isImage && !isViewOnce ? (useThumb ? attachment.thumbnailUrl : attachment.url) : null;
  const preview = useAuthedObjectUrl(previewPath, null, useThumb ? thumbDecrypt : fullDecrypt);
  const full = useAuthedObjectUrl(isImage && !isViewOnce && viewerOpen ? attachment.url : null, null, fullDecrypt);
  const inlineVideo = useAuthedObjectUrl(
    playableVideoMime && !isViewOnce && videoActivated ? attachment.url : null,
    playableVideoMime,
    fullDecrypt,
  );
  const { ref: frameRef, poster } = useVideoPoster(
    playableVideoMime && !isViewOnce && !fullDecrypt ? attachment : null,
    playableVideoMime,
  );
  const modalVideo = useAuthedObjectUrl(
    playableVideoMime && !isViewOnce && viewerOpen ? attachment.url : null,
    playableVideoMime,
    fullDecrypt,
  );

  useEffect(() => {
    if (attachment.viewedByMe) setViewOnceOpened(true);
  }, [attachment.viewedByMe]);

  useEffect(() => () => {
    viewOnceOpenRef.current = false;
    if (viewOnceUrlRef.current) {
      URL.revokeObjectURL(viewOnceUrlRef.current);
      viewOnceUrlRef.current = null;
    }
  }, []);

  function recordViewOnceOpen() {
    setViewOnceOpened(true);
    if (messageId) onViewOnceOpened?.(messageId);
    if (groupId && messageId) {
      const root = resolveChatApiRoot(apiBaseUrl);
      void authorizedFetch(
        `${root}/groups/${encodeURIComponent(groupId)}/messages/${encodeURIComponent(messageId)}/view-once/open`,
        { method: 'POST' },
      ).catch(() => undefined);
    }
  }

  function closeViewOnceModal() {
    viewOnceOpenRef.current = false;
    viewOnceReqRef.current += 1;
    setViewerOpen(false);
    if (viewOnceUrlRef.current) {
      URL.revokeObjectURL(viewOnceUrlRef.current);
      viewOnceUrlRef.current = null;
    }
    setViewOnceState({ url: null, loading: false, error: null });
  }

  async function openViewOnce() {
    if (own || viewOnceOpened || viewOnceState.loading) return;
    const reqId = ++viewOnceReqRef.current;
    viewOnceOpenRef.current = true;
    setViewerOpen(true);
    setViewOnceState({ url: null, loading: true, error: null });
    try {
      const response = await authorizedFetch(resolveMediaUrl(apiBaseUrl, attachment.url));
      if (response.status === 410) {
        recordViewOnceOpen();
        if (viewOnceOpenRef.current && reqId === viewOnceReqRef.current) {
          setViewOnceState({ url: null, loading: false, error: 'This one-time media has already been opened.' });
        }
        return;
      }
      if (!response.ok) {
        const message =
          response.status === 403
            ? 'You cannot open this one-time media.'
            : 'Could not load one-time media.';
        if (viewOnceOpenRef.current && reqId === viewOnceReqRef.current) {
          setViewOnceState({ url: null, loading: false, error: message });
        }
        return;
      }
      recordViewOnceOpen();
      const blob = await decodeFetchedBlob(response, fullDecrypt, playableVideoMime);
      if (!viewOnceOpenRef.current || reqId !== viewOnceReqRef.current) return;
      const objectUrl = URL.createObjectURL(blob);
      if (viewOnceUrlRef.current) URL.revokeObjectURL(viewOnceUrlRef.current);
      viewOnceUrlRef.current = objectUrl;
      setViewOnceState({ url: objectUrl, loading: false, error: null });
    } catch {
      if (viewOnceOpenRef.current && reqId === viewOnceReqRef.current) {
        setViewOnceState({ url: null, loading: false, error: 'Could not load one-time media.' });
      }
    }
  }

  function openVideoModal() {
    inlineVideoRef.current?.pause();
    setViewerOpen(true);
  }

  async function downloadFile() {
    if (isViewOnce || downloading) return;
    setDownloading(true);
    setDownloadError(null);
    try {
      const response = await authorizedFetch(resolveMediaUrl(apiBaseUrl, attachment.url));
      if (!response.ok) throw new Error('Unable to download file.');
      const blob = await decodeFetchedBlob(response, fullDecrypt, null);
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

  if (isViewOnce) {
    const noun = isImage ? 'Photo' : 'Video';
    const disabled = own || viewOnceOpened;
    const statusText = own
      ? 'View once · Sent'
      : viewOnceOpened
        ? `Opened · One-time ${noun.toLowerCase()}`
        : 'Tap to view once';
    const label = own
      ? `${noun} sent as view once`
      : viewOnceOpened
        ? `Opened one-time ${noun.toLowerCase()}`
        : `Open one-time ${noun.toLowerCase()}`;

    return (
      <>
        <div className="cu-chat-viewonce-wrap">
          <button
            type="button"
            className={`cu-chat-viewonce${viewOnceOpened ? ' cu-chat-viewonce-opened' : ''}${own ? ' cu-chat-viewonce-sent' : ''}`}
            aria-label={label}
            disabled={disabled}
            onClick={() => void openViewOnce()}
          >
            <span className="cu-chat-viewonce-badge" aria-hidden="true">
              {viewOnceOpened && !own ? <Icon name="check" size={14} /> : '1'}
            </span>
            <span className="cu-chat-viewonce-meta">
              <strong>{viewOnceOpened && !own ? 'Opened' : noun}</strong>
              <span>{statusText}</span>
            </span>
            <span className="cu-chat-viewonce-icon" aria-hidden="true">
              <Icon name={isImage ? 'image' : 'video'} size={18} />
            </span>
          </button>
        </div>
        <ViewerModal
          open={viewerOpen}
          onClose={closeViewOnceModal}
          title={noun}
          subtitle="View once · closes permanently when dismissed"
          size="lg"
        >
          <div className="cu-chat-lightbox" onContextMenu={(event) => event.preventDefault()}>
            {viewOnceState.loading && <p className="cu-chat-hint">Loading one-time {noun.toLowerCase()}…</p>}
            {!viewOnceState.loading && viewOnceState.error && <p className="cu-chat-hint">{viewOnceState.error}</p>}
            {!viewOnceState.loading && viewOnceState.url && isImage && (
              <img
                src={viewOnceState.url}
                alt={`One-time ${noun.toLowerCase()}`}
                draggable={false}
                onContextMenu={(event) => event.preventDefault()}
              />
            )}
            {!viewOnceState.loading && viewOnceState.url && !isImage && (
              <video
                src={viewOnceState.url}
                controls
                playsInline
                autoPlay
                preload="metadata"
                controlsList="nodownload noplaybackrate"
                disablePictureInPicture
                onContextMenu={(event) => event.preventDefault()}
                aria-label="One-time video"
              />
            )}
            {!viewOnceState.loading && viewOnceState.url && caption?.trim() && (
              <p className="cu-chat-viewonce-caption">{caption}</p>
            )}
          </div>
        </ViewerModal>
      </>
    );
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
        <ViewerModal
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
        </ViewerModal>
      </>
    );
  }

  if (playableVideoMime) {
    const format = videoFormatLabel(playableVideoMime);
    const sizeText = formatFileSize(attachment.sizeBytes);
    const metaText = `${sizeText} · ${format}${downloadError ? ` · ${downloadError}` : downloading ? ' · Downloading…' : ''}`;

    return (
      <>
        <div className="cu-chat-video">
          <div className="cu-chat-video-frame" ref={frameRef}>
            {!videoActivated ? (
              <button
                type="button"
                className="cu-chat-video-play"
                aria-label={`Play video ${attachment.fileName}`}
                onClick={() => setVideoActivated(true)}
              >
                {poster && <img src={poster} alt="" />}
                <span className="cu-chat-video-play-icon" aria-hidden="true">
                  <Icon name="play" size={24} />
                </span>
              </button>
            ) : (
              <>
                {inlineVideo.loading && <div className="cu-chat-photo-placeholder">Loading video…</div>}
                {!inlineVideo.loading && inlineVideo.error && (
                  <div className="cu-chat-photo-placeholder">Video unavailable</div>
                )}
                {!inlineVideo.loading && inlineVideo.url && (
                  <video
                    ref={inlineVideoRef}
                    src={inlineVideo.url}
                    poster={poster ?? undefined}
                    controls
                    playsInline
                    autoPlay
                    preload="metadata"
                    aria-label={attachment.fileName || 'Chat video'}
                  />
                )}
              </>
            )}
          </div>
          <div className="cu-chat-video-bar">
            <span className="cu-chat-file-meta">
              <strong title={attachment.fileName}>{attachment.fileName}</strong>
              <span>{metaText}</span>
            </span>
            <span className="cu-chat-video-actions">
              <button
                type="button"
                className="cu-chat-video-action"
                aria-label={`Open video ${attachment.fileName}`}
                title="Open larger view"
                onClick={openVideoModal}
              >
                <Icon name="expand" size={16} />
              </button>
              <button
                type="button"
                className="cu-chat-video-action"
                aria-label={`Download ${attachment.fileName}`}
                title="Download"
                disabled={downloading}
                onClick={() => void downloadFile()}
              >
                <Icon name="download" size={16} />
              </button>
            </span>
          </div>
        </div>
        <ViewerModal
          open={viewerOpen}
          onClose={() => setViewerOpen(false)}
          title={attachment.fileName || 'Video'}
          subtitle={`${sizeText} · ${format}`}
          size="lg"
          footer={
            <Button variant="secondary" size="sm" loading={downloading} onClick={() => void downloadFile()}>
              <Icon name="download" size={16} /> Download
            </Button>
          }
        >
          <div className="cu-chat-lightbox">
            {modalVideo.loading && <p className="cu-chat-hint">Loading video…</p>}
            {!modalVideo.loading && modalVideo.error && <p className="cu-chat-hint">Could not load video.</p>}
            {!modalVideo.loading && modalVideo.url && (
              <video
                src={modalVideo.url}
                controls
                playsInline
                autoPlay
                preload="metadata"
                aria-label={attachment.fileName || 'Chat video'}
              />
            )}
          </div>
        </ViewerModal>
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
