import { useEffect, useMemo, useState } from 'react';
import { Alert, Badge, Button, Card, EmptyState, Spinner } from '../../components/ui/index.ts';
import { useAuth } from '../../shared/auth/index.ts';
import { isFlagOn } from '../../shared/flags/index.ts';
import { GroupAvatar } from '../../shared/photos/index.ts';
import { createGroupsClient } from '../groups/groupsClient.ts';
import type { GroupDto } from '../groups/types.ts';
import { formatApiErrorMessage } from '../groups/validation.ts';
import { CallButton } from './CallButton.tsx';
import { useCalls } from './callsContext.ts';
import { RecentCalls } from './RecentCalls.tsx';
import { RingAlertsSettings } from './RingAlertsPrompt.tsx';
import './calls.css';

export interface CallsHomePageProps {
  onNavigate: (path: string) => void;
}

/**
 * {@code /calls}: the user's groups, each with its call button, so a call is one click away; their
 * recent calls; and the call alert settings of this device.
 */
export function CallsHomePage({ onNavigate }: CallsHomePageProps) {
  const { authorizedFetch, apiBaseUrl } = useAuth();
  const { connected } = useCalls();
  const groupsClient = useMemo(() => createGroupsClient(authorizedFetch, apiBaseUrl), [authorizedFetch, apiBaseUrl]);
  const [groups, setGroups] = useState<GroupDto[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    groupsClient
      .listGroups({ page: 0, size: 50, sortBy: 'updatedAt', sortDir: 'desc' })
      .then((page) => {
        if (!cancelled) setGroups(page.content);
      })
      .catch((err) => {
        if (!cancelled) {
          setError(formatApiErrorMessage(err, 'Unable to load your groups.'));
          setGroups([]);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [groupsClient]);

  const groupNames = useMemo(() => new Map((groups ?? []).map((group) => [group.id, group.name])), [groups]);
  const groupAvatars = useMemo(
    () => new Map((groups ?? []).map((group) => [group.id, group.avatarUrl ?? null])),
    [groups],
  );

  return (
    <div className="cu-call-home">
      <Card
        title="Calls"
        subtitle="Start an audio or video call with a group, or join one in progress."
        actions={
          <Badge tone={connected ? 'success' : 'neutral'}>{connected ? 'Ready for incoming calls' : 'Connecting...'}</Badge>
        }
      >
        {error && (
          <Alert tone="danger" title="Could not load groups">
            {error}
          </Alert>
        )}
        {groups === null ? (
          <Spinner size="md" label="Loading groups..." />
        ) : groups.length === 0 ? (
          <EmptyState
            title="No groups yet"
            description="Calls happen inside a group. Create or join a group first."
            action={
              <Button variant="primary" size="sm" onClick={() => onNavigate('/groups')}>
                Open Groups
              </Button>
            }
          />
        ) : (
          <ul className="cu-call-group-list">
            {groups.map((group) => (
              <li key={group.id} className="cu-call-group-row">
                <GroupAvatar id={group.id} name={group.name} avatarUrl={group.avatarUrl} size={42} />
                <button
                  type="button"
                  className="cu-call-group-name"
                  onClick={() => onNavigate(`/groups/${encodeURIComponent(group.id)}/chat`)}
                >
                  <span>{group.name}</span>
                  <span className="cu-call-group-meta">
                    {group.memberCount} {group.memberCount === 1 ? 'member' : 'members'}
                  </span>
                </button>
                <CallButton groupId={group.id} />
              </li>
            ))}
          </ul>
        )}
      </Card>
      {isFlagOn('FEATURE_CALL_HISTORY') && groups !== null && (
        <RecentCalls groupNames={groupNames} groupAvatars={groupAvatars} onNavigate={onNavigate} />
      )}
      <RingAlertsSettings />
    </div>
  );
}
