import { useEffect, useMemo, useState } from 'react';
import { Alert, Button, Card } from '../../components/ui/index.ts';
import { useAuth } from '../../shared/auth/index.ts';
import { ChatAttachmentView } from '../chat/ChatAttachmentView.tsx';
import { createChatClient } from '../chat/chatClient.ts';
import { sharedByMonth } from '../chat/chatDisplay.ts';
import type { ChatMessageDto, ChatSearchDto } from '../chat/types.ts';
import { videoMimeType } from '../chat/videoAttachment.ts';
import { SectionHeader } from '../groups/GroupHeader.tsx';
import '../groups/groupPage.css';
import './media.css';

const MAX_SCANNED_ITEMS = 900;

export function filterVideoMessages(items: readonly ChatMessageDto[]): ChatMessageDto[] {
  return items.filter(
    (message) => Boolean(message.attachment && videoMimeType(message.attachment)),
  );
}

export interface GroupVideosPageProps {
  /** The group or personal chat. */
  groupId: string;
  onBack?: () => void;
}

/** MP4 and WebM videos shared in the group or personal chat. */
export function GroupVideosPage({ groupId, onBack }: GroupVideosPageProps) {
  const { authorizedFetch, apiBaseUrl } = useAuth();
  const client = useMemo(
    () => createChatClient(authorizedFetch, apiBaseUrl),
    [authorizedFetch, apiBaseUrl],
  );
  const [list, setList] = useState<ChatSearchDto | null>(null);
  const [wanted, setWanted] = useState<{ before: string | null } | null>({ before: null });
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!wanted) return;
    let cancelled = false;
    client
      .listShared(groupId, 'FILES', wanted.before)
      .then((page) => {
        if (cancelled) return;
        setList((previous) => ({
          ...page,
          items: [...(wanted.before ? (previous?.items ?? []) : []), ...page.items],
        }));
        setWanted(null);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : 'Unable to load videos.');
        setWanted(null);
      });
    return () => {
      cancelled = true;
    };
  }, [client, groupId, wanted]);

  const videos = useMemo(() => filterVideoMessages(list?.items ?? []), [list]);

  // Keep scanning older FILE pages when no videos have been found yet so older videos surface cleanly.
  const scanOlder = Boolean(
    !wanted &&
      !error &&
      list?.hasMore &&
      videos.length === 0 &&
      list.items.length < MAX_SCANNED_ITEMS,
  );
  useEffect(() => {
    if (scanOlder) setWanted({ before: list?.nextBefore ?? null });
  }, [scanOlder, list]);

  function loadMore() {
    setError(null);
    setWanted({ before: list?.nextBefore ?? null });
  }

  return (
    <div className="cu-group-page">
      <div className="cu-group-main">
        <SectionHeader
          title="Videos"
          groupName=""
          onBack={onBack ?? (() => window.history.back())}
        />
        <div className="cu-page-scroll">
          <div className="cu-page-inner">
            <Card title="Shared videos">
              <div className="cu-shared-body" aria-label="Videos" aria-busy={wanted !== null}>
                {error && (
                  <Alert
                    tone="danger"
                    actions={
                      <Button size="sm" variant="secondary" onClick={loadMore}>
                        Try again
                      </Button>
                    }
                  >
                    {error}
                  </Alert>
                )}
                {sharedByMonth(videos).map(({ month, items }) => (
                  <div key={month}>
                    <h4>{month}</h4>
                    <ul className="cu-shared-rows">
                      {items.map(
                        (message) =>
                          message.attachment && (
                            <li key={message.messageId}>
                              <ChatAttachmentView attachment={message.attachment} />
                            </li>
                          ),
                      )}
                    </ul>
                  </div>
                ))}
                {(wanted || scanOlder) && <p className="cu-shared-note">Loading…</p>}
                {!wanted && !scanOlder && !error && videos.length === 0 && (
                  <p className="cu-shared-note">Videos sent in this chat show up here.</p>
                )}
                {!wanted && !scanOlder && !error && list?.hasMore && (
                  <div className="cu-shared-note">
                    <Button variant="ghost" size="sm" onClick={loadMore}>
                      Show older
                    </Button>
                  </div>
                )}
              </div>
            </Card>
          </div>
        </div>
      </div>
    </div>
  );
}
