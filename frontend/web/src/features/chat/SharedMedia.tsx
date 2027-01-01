import { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Button, Icon, Tabs } from '../../components/ui/index.ts';
import { useAuth } from '../../shared/auth/index.ts';
import { ChatAttachmentView } from './ChatAttachmentView.tsx';
import { createChatClient } from './chatClient.ts';
import { linksIn, sharedByMonth } from './chatDisplay.ts';
import { formatFileSize } from './chatLogic.ts';
import { resolveMediaUrl } from './mediaUrl.ts';
import type { ChatAttachmentDto, ChatMessageDto, ChatSearchDto, SharedKind } from './types.ts';
import { VoiceMessage } from './VoiceMessage.tsx';

export const SHARED_TABS: readonly { id: SharedKind; label: string; empty: string }[] = [
  { id: 'MEDIA', label: 'Media', empty: 'Photos sent in this chat show up here.' },
  { id: 'FILES', label: 'Files', empty: 'Files sent in this chat show up here.' },
  { id: 'LINKS', label: 'Links', empty: 'Links sent in this chat show up here.' },
  { id: 'AUDIO', label: 'Audio', empty: 'Voice messages and audio files sent in this chat show up here.' },
];
/** A search looks through at most this many. */
const MAX_SEARCHED = 900;

/** Recognizes voice messages and audio file attachments (excluding one-time media). */
export function isAudioAttachment(
  attachment: Pick<ChatAttachmentDto, 'kind' | 'contentType' | 'fileName' | 'viewOnce'>,
): boolean {
  if (attachment.viewOnce) return false;
  if (attachment.kind === 'VOICE') return true;
  if (attachment.kind !== 'FILE') return false;
  const baseMime = (attachment.contentType ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
  if (baseMime.startsWith('audio/')) return true;
  return /\.(mp3|m4a|ogg|wav|aac|flac|opus)$/i.test(attachment.fileName ?? '');
}

/** Inline player row for audio files (MP3, WAV, M4A, OGG, etc.) shared in chat. */
function AudioFileAttachment({ attachment }: { attachment: ChatAttachmentDto }) {
  const { authorizedFetch, apiBaseUrl } = useAuth();
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const urlRef = useRef<string | null>(null);

  useEffect(() => () => {
    if (urlRef.current) {
      URL.revokeObjectURL(urlRef.current);
      urlRef.current = null;
    }
  }, []);

  async function loadAudio() {
    if (audioUrl || loading) return;
    setLoading(true);
    setError(null);
    try {
      const response = await authorizedFetch(resolveMediaUrl(apiBaseUrl, attachment.url));
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      if (urlRef.current) URL.revokeObjectURL(urlRef.current);
      urlRef.current = url;
      setAudioUrl(url);
    } catch {
      setError('Audio unavailable');
    } finally {
      setLoading(false);
    }
  }

  async function downloadFile() {
    if (downloading) return;
    setDownloading(true);
    setError(null);
    try {
      const response = await authorizedFetch(resolveMediaUrl(apiBaseUrl, attachment.url));
      if (!response.ok) throw new Error('Unable to download file.');
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = attachment.fileName || 'audio';
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      setError('Download failed');
    } finally {
      setDownloading(false);
    }
  }

  return (
    <div className="cu-shared-audio-item">
      <div className="cu-shared-audio-row">
        <button
          type="button"
          className="cu-chat-voice-play"
          aria-label={`Play audio ${attachment.fileName}`}
          aria-busy={loading}
          onClick={() => void loadAudio()}
        >
          <Icon name="play" size={20} />
        </button>
        <span className="cu-chat-file-meta">
          <strong title={attachment.fileName}>{attachment.fileName}</strong>
          <span>
            {formatFileSize(attachment.sizeBytes)}
            {error ? ` · ${error}` : loading ? ' · Loading…' : ''}
          </span>
        </span>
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
      </div>
      {audioUrl && (
        <audio
          className="cu-shared-audio-player"
          src={audioUrl}
          controls
          autoPlay
          preload="metadata"
          aria-label={attachment.fileName || 'Audio file'}
        />
      )}
    </div>
  );
}

function matches(message: ChatMessageDto, query: string): boolean {
  return `${message.body ?? ''} ${message.attachment?.fileName ?? ''}`.toLowerCase().includes(query);
}

/** Photos, files and links of a chat, newest first, with a search. */
export function SharedMedia({ conversationId }: { conversationId: string }) {
  const [kind, setKind] = useState<SharedKind>('MEDIA');
  const [query, setQuery] = useState('');
  return (
    <section className="cu-shared" aria-label="Shared in this chat">
      <div className="cu-shared-top">
        <Tabs
          items={SHARED_TABS.map(({ id, label }) => ({ id, label }))}
          value={kind}
          onChange={setKind}
          ariaLabel="What was shared"
        />
        <label className="cu-side-search">
          <Icon name="search" size={18} />
          <span className="cu-sr-only">Search what was shared</span>
          <input type="search" placeholder="Search" value={query} onChange={(event) => setQuery(event.target.value)} />
        </label>
      </div>
      <SharedList key={`${conversationId}:${kind}`} conversationId={conversationId} kind={kind} query={query.trim().toLowerCase()} />
    </section>
  );
}

/** One kind of what was shared; give it a new key when the kind or the chat changes. */
export function SharedList({ conversationId, kind, query }: { conversationId: string; kind: SharedKind; query: string }) {
  const { authorizedFetch, apiBaseUrl } = useAuth();
  const client = useMemo(() => createChatClient(authorizedFetch, apiBaseUrl), [authorizedFetch, apiBaseUrl]);
  const [list, setList] = useState<ChatSearchDto | null>(null);
  const [wanted, setWanted] = useState<{ before: string | null } | null>({ before: null });
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!wanted) return;
    let cancelled = false;
    client
      .listShared(conversationId, kind, wanted.before)
      .then((page) => {
        if (cancelled) return;
        setList((previous) => ({ ...page, items: [...(wanted.before ? (previous?.items ?? []) : []), ...page.items] }));
        setWanted(null);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : 'Unable to load what was shared here.');
        setWanted(null);
      });
    return () => {
      cancelled = true;
    };
  }, [client, conversationId, kind, wanted]);

  function loadMore() {
    setError(null);
    setWanted({ before: list?.nextBefore ?? null });
  }

  // A search covers older pages too, not only what was loaded so far.
  const searchOlder = Boolean(query && !wanted && !error && list?.hasMore && list.items.length < MAX_SEARCHED);
  useEffect(() => {
    if (searchOlder) setWanted({ before: list?.nextBefore ?? null });
  }, [searchOlder, list]);

  const shown = (list?.items ?? []).filter((message) => !query || matches(message, query));
  const tab = SHARED_TABS.find(({ id }) => id === kind)!;

  return (
    <div className="cu-shared-body" role="tabpanel" aria-label={tab.label} aria-busy={wanted !== null}>
      {error && (
        <Alert tone="danger" actions={<Button size="sm" variant="secondary" onClick={loadMore}>Try again</Button>}>
          {error}
        </Alert>
      )}
      {sharedByMonth(shown).map(({ month, items }) => (
        <div key={month}>
          <h4>{month}</h4>
          <ul className={kind === 'MEDIA' ? 'cu-shared-grid' : 'cu-shared-rows'}>
            {items.map((message) =>
              kind === 'LINKS' ? (
                <li key={message.messageId} className="cu-shared-link">
                  <Icon name="link" size={20} />
                  <div>
                    {linksIn(message.body ?? '').map((href) => (
                      <a key={href} href={href} target="_blank" rel="noopener noreferrer nofollow">
                        {href}
                      </a>
                    ))}
                    <p>{message.body}</p>
                  </div>
                </li>
              ) : kind === 'AUDIO' ? (
                message.attachment && (
                  <li key={message.messageId} className="cu-shared-audio-entry">
                    {message.attachment.kind === 'VOICE' ? (
                      <VoiceMessage attachment={message.attachment} />
                    ) : (
                      <AudioFileAttachment attachment={message.attachment} />
                    )}
                  </li>
                )
              ) : (
                message.attachment && (
                  <li key={message.messageId}>
                    <ChatAttachmentView attachment={message.attachment} />
                  </li>
                )
              ),
            )}
          </ul>
        </div>
      ))}
      {wanted && <p className="cu-shared-note">Loading…</p>}
      {!wanted && !error && shown.length === 0 && (
        <p className="cu-shared-note">{query ? `Nothing matched “${query}”.` : tab.empty}</p>
      )}
      {!wanted && !error && list?.hasMore && !query && (
        <div className="cu-shared-note">
          <Button variant="ghost" size="sm" onClick={loadMore}>
            Show older
          </Button>
        </div>
      )}
    </div>
  );
}
