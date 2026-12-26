import { useEffect, useRef, useState } from 'react';
import { Button, Icon } from '../../components/ui/index.ts';
import { findInMessages } from './chatDisplay.ts';
import { formatMessageTime, senderLabel } from './chatLogic.ts';
import type { ChatMessageDto, ChatSearchDto } from './types.ts';

export interface ChatSearchProps {
  /** The messages loaded so far: all there is to search without {@code search}. */
  messages: readonly ChatMessageDto[];
  /** Searches the whole history. */
  search?: (query: string, before?: string | null) => Promise<ChatSearchDto>;
  namesById: ReadonlyMap<string, string>;
  currentUserId: string | null;
  onPick: (messageId: string) => void;
  onClose: () => void;
}

/** Wait this long after the last key before asking Chat Service. */
const TYPING_PAUSE_MS = 300;

interface Found extends ChatSearchDto {
  query: string;
  error?: string;
}

/** Search in the group's messages; a result jumps to its message. */
export function ChatSearch({ messages, search, namesById, currentUserId, onPick, onClose }: ChatSearchProps) {
  const [input, setInput] = useState('');
  const [found, setFound] = useState<Found | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const searchRef = useRef(search);
  useEffect(() => {
    searchRef.current = search;
  }, [search]);

  const query = input.trim();
  const onServer = Boolean(search);

  useEffect(() => {
    if (!query || !onServer) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      searchRef.current?.(query).then(
        (result) => {
          if (!cancelled) setFound({ ...result, query });
        },
        (err: unknown) => {
          const error = err instanceof Error ? err.message : 'Unable to search the chat.';
          if (!cancelled) setFound({ items: [], hasMore: false, nextBefore: null, query, error });
        },
      );
    }, TYPING_PAUSE_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query, onServer]);

  async function loadMore() {
    if (!found?.nextBefore || !search) return;
    setLoadingMore(true);
    try {
      const older = await search(found.query, found.nextBefore);
      setFound((now) =>
        now?.query === found.query ? { ...older, query: now.query, items: [...now.items, ...older.items] } : now,
      );
    } catch (err) {
      setFound((now) => now && { ...now, error: err instanceof Error ? err.message : 'Unable to search the chat.' });
    } finally {
      setLoadingMore(false);
    }
  }

  // Results of an earlier query are not shown for this one.
  const answer = found?.query === query ? found : null;
  const results = onServer ? (answer?.items ?? []) : findInMessages(messages, query);

  function status(): string | null {
    if (answer?.error) return answer.error;
    if (results.length > 0) return null;
    if (onServer && !answer) return 'Searching…';
    return onServer ? 'No messages match.' : 'No loaded messages match.';
  }

  return (
    <div className="cu-chat-search" role="search">
      <div className="cu-chat-search-row">
        <Icon name="search" size={18} />
        <input
          type="search"
          autoFocus
          aria-label="Search messages"
          placeholder="Search messages"
          maxLength={100}
          value={input}
          onChange={(event) => setInput(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Escape') onClose();
            if (event.key === 'Enter' && results[0]) onPick(results[0].messageId);
          }}
        />
        <button type="button" className="cu-icon-btn" aria-label="Close search" onClick={onClose}>
          <Icon name="close" />
        </button>
      </div>
      {query && (
        <div className="cu-chat-search-results">
          {status() && <p role="status">{status()}</p>}
          {results.map((message) => (
            <button key={message.messageId} type="button" onClick={() => onPick(message.messageId)}>
              <strong>{senderLabel(message, namesById, currentUserId)}</strong>
              <time dateTime={message.createdAt}>{formatMessageTime(message.createdAt)}</time>
              <span>{message.body}</span>
            </button>
          ))}
          {answer?.hasMore && (
            <div className="cu-chat-search-more">
              <Button variant="ghost" size="sm" loading={loadingMore} onClick={() => void loadMore()}>
                Show older results
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
