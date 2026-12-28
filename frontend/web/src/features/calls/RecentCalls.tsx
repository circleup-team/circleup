import { useEffect, useMemo, useState } from 'react';
import { Alert, Avatar, Button, Card, EmptyState, Icon, Spinner } from '../../components/ui/index.ts';
import { useAuth } from '../../shared/auth/index.ts';
import { GroupAvatar } from '../../shared/photos/index.ts';
import { formatListTime } from '../groups/groupPreviews.ts';
import { createGroupsClient } from '../groups/groupsClient.ts';
import { formatApiErrorMessage } from '../groups/validation.ts';
import { appendHistory, describeHistoryItem } from './callHistory.ts';
import { callPath } from './callSignals.ts';
import { createCallsClient } from './callsClient.ts';
import type { CallHistoryItemDto } from './types.ts';
import './calls.css';
import { clockOptions } from '../../shared/preferences/index.ts';

const FORMER_GROUP = 'A group you left';

export interface RecentCallsProps {
  /** Names of the groups the page already has; the others are looked up. */
  groupNames: ReadonlyMap<string, string>;
  /** Profile photo URLs of the groups the page already loaded. */
  groupAvatars?: ReadonlyMap<string, string | null>;
  onNavigate: (path: string) => void;
}

/** The user's own calls, newest first: outgoing, incoming, declined and missed. */
export function RecentCalls({ groupNames, groupAvatars, onNavigate }: RecentCallsProps) {
  const { authorizedFetch, apiBaseUrl, user } = useAuth();
  const client = useMemo(() => createCallsClient(authorizedFetch, apiBaseUrl), [authorizedFetch, apiBaseUrl]);
  const groupsClient = useMemo(() => createGroupsClient(authorizedFetch, apiBaseUrl), [authorizedFetch, apiBaseUrl]);
  const [items, setItems] = useState<CallHistoryItemDto[] | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lookedUp, setLookedUp] = useState<ReadonlyMap<string, { name: string; avatarUrl: string | null }>>(
    new Map(),
  );
  const [contactNames, setContactNames] = useState<ReadonlyMap<string, string>>(new Map());

  useEffect(() => {
    let cancelled = false;
    client
      .listHistory()
      .then((page) => {
        if (cancelled) return;
        setItems(page.items);
        setHasMore(page.hasMore);
      })
      .catch((err) => {
        if (cancelled) return;
        setItems([]);
        setError(formatApiErrorMessage(err, 'Unable to load your calls.'));
      });
    return () => {
      cancelled = true;
    };
  }, [client]);

  const missingIds = [
    ...new Set((items ?? []).map((item) => item.call.groupId).filter((id): id is string => Boolean(id))),
  ]
    .filter((id) => !groupNames.has(id) && !lookedUp.has(id))
    .join(',');
  const hasDirectCalls = (items ?? []).some((item) => item.call.callScope === 'DIRECT' || !item.call.groupId);

  useEffect(() => {
    if (!hasDirectCalls || contactNames.size > 0) return;
    let cancelled = false;
    groupsClient
      .listContacts()
      .then((contacts) => {
        if (cancelled) return;
        setContactNames(new Map(contacts.map((c) => [c.userId, c.displayName] as const)));
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [groupsClient, hasDirectCalls, contactNames.size]);

  useEffect(() => {
    if (!missingIds) return;
    let cancelled = false;
    void Promise.all(
      missingIds.split(',').map((id) =>
        groupsClient.getGroup(id).then(
          (group) => [id, { name: group.name, avatarUrl: group.avatarUrl ?? null }] as const,
          () => [id, { name: FORMER_GROUP, avatarUrl: null }] as const,
        ),
      ),
    ).then((found) => {
      if (!cancelled) setLookedUp((current) => new Map([...current, ...found]));
    });
    return () => {
      cancelled = true;
    };
  }, [groupsClient, missingIds]);

  const loadMore = async () => {
    if (!items?.length) return;
    setLoadingMore(true);
    setError(null);
    try {
      const page = await client.listHistory(items[items.length - 1]!.call.callId);
      setItems((current) => appendHistory(current ?? [], page.items));
      setHasMore(page.hasMore);
    } catch (err) {
      setError(formatApiErrorMessage(err, 'Unable to load older calls.'));
    } finally {
      setLoadingMore(false);
    }
  };

  return (
    <Card title="Recent calls">
      {error && (
        <Alert tone="danger" title="Could not load calls">
          {error}
        </Alert>
      )}
      {items === null ? (
        <Spinner size="md" label="Loading calls..." />
      ) : items.length === 0 ? (
        !error && <EmptyState title="No calls yet" description="Calls you make, answer or miss show up here." />
      ) : (
        <ul className="cu-call-group-list" aria-label="Recent calls">
          {items.map((item) => {
            const { call } = item;
            const peerId =
              call.callScope === 'DIRECT' || !call.groupId
                ? call.startedBy === user?.id
                  ? call.targetUserId ?? call.startedBy
                  : call.startedBy
                : null;
            const rowName = call.groupId
              ? groupNames.get(call.groupId) ?? lookedUp.get(call.groupId)?.name ?? '…'
              : (peerId ? contactNames.get(peerId) : undefined) ?? 'Direct call';
            const groupAvatarUrl = call.groupId
              ? groupAvatars?.get(call.groupId) ?? lookedUp.get(call.groupId)?.avatarUrl ?? null
              : null;
            return (
              <RecentCallRow
                key={call.callId}
                item={item}
                groupName={rowName}
                groupAvatarUrl={groupAvatarUrl}
                peerId={peerId}
                onNavigate={onNavigate}
              />
            );
          })}
        </ul>
      )}
      {hasMore && (
        <Button variant="ghost" size="sm" disabled={loadingMore} onClick={() => void loadMore()}>
          {loadingMore ? 'Loading...' : 'Show older calls'}
        </Button>
      )}
    </Card>
  );
}

export interface RecentCallRowProps {
  item: CallHistoryItemDto;
  groupName: string;
  groupAvatarUrl?: string | null;
  peerId?: string | null;
  onNavigate: (path: string) => void;
}

/** One call. An open call leads to the call, an ended one to the group's chat (or calls page for 1:1). */
export function RecentCallRow({ item, groupName, groupAvatarUrl, peerId, onNavigate }: RecentCallRowProps) {
  const { call } = item;
  const line = describeHistoryItem(item);
  const isDirect = call.callScope === 'DIRECT' || !call.groupId;
  const avatarId = call.groupId ?? peerId ?? call.callId;
  const target =
    call.status === 'ENDED'
      ? call.groupId
        ? `/groups/${encodeURIComponent(call.groupId)}/chat`
        : '/calls'
      : callPath(call.callId);
  return (
    <li className="cu-call-group-row">
      {isDirect ? (
        <Avatar id={avatarId} name={groupName} size={42} />
      ) : (
        <GroupAvatar id={avatarId} name={groupName} avatarUrl={groupAvatarUrl} size={42} />
      )}
      <button
        type="button"
        className="cu-call-group-name"
        disabled={groupName === FORMER_GROUP}
        onClick={() => onNavigate(target)}
      >
        <span>
          {groupName}
          {isDirect ? ' · Direct' : ''}
        </span>
        <span className={line.missed ? 'cu-call-group-meta cu-call-missed' : 'cu-call-group-meta'}>
          <span className={line.outgoing ? 'cu-call-direction is-outgoing' : 'cu-call-direction'} aria-hidden="true">
            <Icon name="back" size={14} />
          </span>
          {line.text}
        </span>
      </button>
      <time className="cu-call-time" dateTime={call.startedAt} title={new Date(call.startedAt).toLocaleString(undefined, clockOptions())}>
        {formatListTime(call.startedAt)}
      </time>
    </li>
  );
}
