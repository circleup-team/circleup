import { useEffect, useRef, useState } from 'react';
import { useAuth } from '../../shared/auth/index.ts';
import { createChatClient } from '../chat/chatClient.ts';
import { onGroupListEvent } from './groupListEvents.ts';
import type { GroupPreview, GroupPreviews } from './groupPreviews.ts';

const REFRESH_MS = 30_000;
const PARALLEL = 6;

/**
 * Unread count and last message of each group. The last message is loaded again only when the unread
 * count changed; the open group reports its own changes. {@code refreshKey} asks for a refresh now.
 */
export function useGroupPreviews(groupIds: readonly string[], refreshKey: unknown): GroupPreviews {
  const { authorizedFetch, apiBaseUrl } = useAuth();
  const [previews, setPreviews] = useState<GroupPreviews>({});
  const previewsRef = useRef(previews);
  const idsKey = groupIds.join(',');

  useEffect(() => {
    previewsRef.current = previews;
  }, [previews]);

  useEffect(
    () =>
      onGroupListEvent((event) => {
        if (event.type !== 'unread' && event.type !== 'last-message') return;
        setPreviews((all) => {
          const current: GroupPreview = all[event.groupId] ?? { unread: 0 };
          const next = event.type === 'unread' ? { ...current, unread: event.count } : { ...current, last: event.message };
          return { ...all, [event.groupId]: next };
        });
      }),
    [],
  );

  useEffect(() => {
    if (!idsKey) return undefined;
    const client = createChatClient(authorizedFetch, apiBaseUrl);
    let cancelled = false;

    async function refreshOne(groupId: string) {
      try {
        const { unreadCount } = await client.getUnread(groupId);
        const known = previewsRef.current[groupId];
        let last = known?.last;
        if (last === undefined || known?.unread !== unreadCount) {
          last = (await client.listMessages(groupId, { limit: 1 })).items.at(-1) ?? null;
        }
        if (!cancelled) setPreviews((all) => ({ ...all, [groupId]: { unread: unreadCount, last } }));
      } catch {
        // The preview is a hint; the row keeps what it showed.
      }
    }

    async function refreshAll() {
      if (document.visibilityState === 'hidden') return;
      const queue = idsKey.split(',');
      await Promise.all(
        Array.from({ length: PARALLEL }, async () => {
          for (let id = queue.shift(); id && !cancelled; id = queue.shift()) await refreshOne(id);
        }),
      );
    }

    void refreshAll();
    const timer = window.setInterval(() => void refreshAll(), REFRESH_MS);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [authorizedFetch, apiBaseUrl, idsKey, refreshKey]);

  return previews;
}
