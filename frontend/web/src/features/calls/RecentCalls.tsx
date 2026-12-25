import { useEffect, useMemo, useState } from 'react';
import { Alert, Avatar, Button, Card, EmptyState, Icon, Spinner } from '../../components/ui/index.ts';
import { useAuth } from '../../shared/auth/index.ts';
import { formatListTime } from '../groups/groupPreviews.ts';
import { createGroupsClient } from '../groups/groupsClient.ts';
import { formatApiErrorMessage } from '../groups/validation.ts';
import { appendHistory, describeHistoryItem } from './callHistory.ts';
import { callPath } from './callSignals.ts';
import { createCallsClient } from './callsClient.ts';
import type { CallHistoryItemDto } from './types.ts';
import './calls.css';

const FORMER_GROUP = 'A group you left';

export interface RecentCallsProps {
  /** Names of the groups the page already has; the others are looked up. */
  groupNames: ReadonlyMap<string, string>;
  onNavigate: (path: string) => void;
}

/** The user's own calls, newest first: outgoing, incoming, declined and missed. */
export function RecentCalls({ groupNames, onNavigate }: RecentCallsProps) {
  const { authorizedFetch, apiBaseUrl } = useAuth();
  const client = useMemo(() => createCallsClient(authorizedFetch, apiBaseUrl), [authorizedFetch, apiBaseUrl]);
  const groupsClient = useMemo(() => createGroupsClient(authorizedFetch, apiBaseUrl), [authorizedFetch, apiBaseUrl]);
  const [items, setItems] = useState<CallHistoryItemDto[] | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lookedUp, setLookedUp] = useState<ReadonlyMap<string, string>>(new Map());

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

  const missingIds = [...new Set((items ?? []).map((item) => item.call.groupId))]
    .filter((id) => !groupNames.has(id) && !lookedUp.has(id))
    .join(',');

  useEffect(() => {
    if (!missingIds) return;
    let cancelled = false;
    void Promise.all(
      missingIds.split(',').map((id) =>
        groupsClient.getGroup(id).then(
          (group) => [id, group.name] as const,
          () => [id, FORMER_GROUP] as const,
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
          {items.map((item) => (
            <RecentCallRow
              key={item.call.callId}
              item={item}
              groupName={groupNames.get(item.call.groupId) ?? lookedUp.get(item.call.groupId) ?? '…'}
              onNavigate={onNavigate}
            />
          ))}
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
  onNavigate: (path: string) => void;
}

/** One call. An open call leads to the call, an ended one to the group's chat. */
export function RecentCallRow({ item, groupName, onNavigate }: RecentCallRowProps) {
  const { call } = item;
  const line = describeHistoryItem(item);
  const target =
    call.status === 'ENDED' ? `/groups/${encodeURIComponent(call.groupId)}/chat` : callPath(call.callId);
  return (
    <li className="cu-call-group-row">
      <Avatar id={call.groupId} name={groupName} size={42} />
      <button
        type="button"
        className="cu-call-group-name"
        disabled={groupName === FORMER_GROUP}
        onClick={() => onNavigate(target)}
      >
        <span>{groupName}</span>
        <span className={line.missed ? 'cu-call-group-meta cu-call-missed' : 'cu-call-group-meta'}>
          <span className={line.outgoing ? 'cu-call-direction is-outgoing' : 'cu-call-direction'} aria-hidden="true">
            <Icon name="back" size={14} />
          </span>
          {line.text}
        </span>
      </button>
      <time className="cu-call-time" dateTime={call.startedAt} title={new Date(call.startedAt).toLocaleString()}>
        {formatListTime(call.startedAt)}
      </time>
    </li>
  );
}
