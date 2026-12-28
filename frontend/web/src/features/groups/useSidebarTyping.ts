import { useEffect, useMemo, useRef, useState } from 'react';
import { isFlagOn } from '../../shared/flags/index.ts';
import { ChatSocket, type TypingParticipant } from '../chat/index.ts';
import { useChatSocketUrl } from '../chat/useChatSocketUrl.ts';
import type { ChatTypingActivity } from '../chat/types.ts';
import { emitGroupListEvent, onGroupListEvent } from './groupListEvents.ts';
import type { ContactDto } from './types.ts';

/** How long a remote typing/recording state stays visible without a keepalive frame. */
const SIDEBAR_TYPING_SHOWN_MS = 5_000;

interface ActiveTyper {
  userId: string;
  activity: ChatTypingActivity;
}

/**
 * Watches all visible sidebar conversations over {@code /ws/chat} ({@code WATCH}) and listens to
 * open-chat typing updates so every row in the sidebar shows live typing/recording states without
 * joining background presence or suppressing unread notifications.
 */
export function useSidebarTyping(
  watchIds: readonly string[],
  contactsById: ReadonlyMap<string, ContactDto>,
  currentUserId: string | undefined,
): ReadonlyMap<string, readonly TypingParticipant[]> {
  const getUrl = useChatSocketUrl();
  const [byGroup, setByGroup] = useState<ReadonlyMap<string, readonly ActiveTyper[]>>(() => new Map());
  const [openTypers, setOpenTypers] = useState<ReadonlyMap<string, readonly TypingParticipant[]>>(() => new Map());
  const socketRef = useRef<ChatSocket | null>(null);
  const timersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const currentUserIdRef = useRef(currentUserId);
  const watchKey = watchIds.join(',');
  const watchKeyRef = useRef(watchKey);

  useEffect(() => {
    currentUserIdRef.current = currentUserId;
    watchKeyRef.current = watchKey;
  }, [currentUserId, watchKey]);

  useEffect(() => {
    const unsubscribe = onGroupListEvent((event) => {
      if (event.type === 'typing') {
        setOpenTypers((current) => {
          const next = new Map(current);
          if (event.typers.length > 0) next.set(event.groupId, event.typers);
          else next.delete(event.groupId);
          return next;
        });
      } else if (event.type === 'last-message' && event.message.senderId) {
        const key = `${event.groupId}:${event.message.senderId}`;
        const existing = timersRef.current.get(key);
        if (existing) {
          clearTimeout(existing);
          timersRef.current.delete(key);
        }
        setByGroup((current) => clearGroupTyper(current, event.groupId, event.message.senderId!));
      }
    });
    return unsubscribe;
  }, []);

  useEffect(() => {
    if (!currentUserId || !isFlagOn('FEATURE_TYPING_INDICATOR')) {
      return undefined;
    }

    const timers = timersRef.current;
    const stopTyper = (groupId: string, userId: string) => {
      const key = `${groupId}:${userId}`;
      const timer = timers.get(key);
      if (timer) {
        clearTimeout(timer);
        timers.delete(key);
      }
      setByGroup((current) => clearGroupTyper(current, groupId, userId));
    };

    const initialWatch = watchKeyRef.current ? watchKeyRef.current.split(',') : [];
    const socket = new ChatSocket({
      watchGroupIds: initialWatch,
      getUrl,
      onTyping: ({ groupId, userId, activity, active }) => {
        if (!userId || userId === currentUserIdRef.current) return;
        if (active === false) {
          stopTyper(groupId, userId);
          return;
        }
        const resolvedActivity: ChatTypingActivity = activity ?? 'typing';
        const key = `${groupId}:${userId}`;
        const prevTimer = timers.get(key);
        if (prevTimer) clearTimeout(prevTimer);
        timers.set(
          key,
          setTimeout(() => stopTyper(groupId, userId), SIDEBAR_TYPING_SHOWN_MS),
        );
        setByGroup((current) => upsertGroupTyper(current, groupId, userId, resolvedActivity));
      },
      onEvent: ({ type, groupId, message }) => {
        if (type === 'MESSAGE' && message.senderId) {
          stopTyper(groupId, message.senderId);
        }
        if (type === 'MESSAGE' || type === 'DELETED') {
          emitGroupListEvent({ type: 'last-message', groupId, message });
        }
      },
    });
    socketRef.current = socket;
    socket.start();

    return () => {
      socketRef.current = null;
      socket.stop();
      timers.forEach((timer) => clearTimeout(timer));
      timers.clear();
      setByGroup(new Map());
    };
  }, [currentUserId, getUrl]); // watchKey updates go through setWatchGroupIds below without reconnecting.

  useEffect(() => {
    const ids = watchKey ? watchKey.split(',') : [];
    socketRef.current?.setWatchGroupIds(ids);
  }, [watchKey]);

  return useMemo(() => {
    const result = new Map<string, readonly TypingParticipant[]>();
    for (const [groupId, list] of byGroup.entries()) {
      if (list.length === 0) continue;
      result.set(
        groupId,
        list.map((entry) => ({
          name: contactsById.get(entry.userId)?.displayName ?? 'Someone',
          activity: entry.activity,
        })),
      );
    }
    for (const [groupId, typers] of openTypers.entries()) {
      if (typers.length > 0) result.set(groupId, typers);
    }
    return result;
  }, [byGroup, openTypers, contactsById]);
}

function clearGroupTyper(
  current: ReadonlyMap<string, readonly ActiveTyper[]>,
  groupId: string,
  userId: string,
): ReadonlyMap<string, readonly ActiveTyper[]> {
  const existing = current.get(groupId);
  if (!existing?.some((item) => item.userId === userId)) return current;
  const next = new Map(current);
  const filtered = existing.filter((item) => item.userId !== userId);
  if (filtered.length > 0) next.set(groupId, filtered);
  else next.delete(groupId);
  return next;
}

function upsertGroupTyper(
  current: ReadonlyMap<string, readonly ActiveTyper[]>,
  groupId: string,
  userId: string,
  activity: ChatTypingActivity,
): ReadonlyMap<string, readonly ActiveTyper[]> {
  const existing = current.get(groupId) ?? [];
  const match = existing.find((item) => item.userId === userId);
  if (match && match.activity === activity) return current;
  const next = new Map(current);
  const updated = match
    ? existing.map((item) => (item.userId === userId ? { userId, activity } : item))
    : [...existing, { userId, activity }];
  next.set(groupId, updated);
  return next;
}
