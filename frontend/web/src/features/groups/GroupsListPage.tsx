import { useEffect, useId, useMemo, useState } from 'react';
import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  Input,
  Spinner,
} from '../../components/ui/index.ts';
import { useAuth } from '../../shared/auth/index.ts';
import { GroupFormModal } from './GroupFormModal.tsx';
import { createGroupsClient } from './groupsClient.ts';
import type { GroupDto, ListGroupsParams } from './types.ts';
import { formatApiErrorMessage } from './validation.ts';
import './groups.css';

export interface GroupsListPageProps {
  onOpenGroup: (groupId: string) => void;
  onOpenInvites: () => void;
}

export function GroupsListPage({ onOpenGroup, onOpenInvites }: GroupsListPageProps) {
  const sortSelectId = useId();
  const { authorizedFetch, apiBaseUrl, user } = useAuth();
  const client = useMemo(
    () => createGroupsClient(authorizedFetch, apiBaseUrl),
    [authorizedFetch, apiBaseUrl],
  );

  const [groups, setGroups] = useState<GroupDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [sortBy, setSortBy] = useState<NonNullable<ListGroupsParams['sortBy']>>('updatedAt');
  const [createOpen, setCreateOpen] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);

  useEffect(() => {
    let cancelled = false;
    client
      .listGroups({
        page: 0,
        size: 50,
        sortBy,
        sortDir: sortBy === 'name' ? 'asc' : 'desc',
        search,
      })
      .then((page) => {
        if (!cancelled) {
          setGroups(page.content);
          setError(null);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(formatApiErrorMessage(err, 'Could not load your groups.'));
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [client, search, sortBy, reloadNonce]);

  function handleSearchChange(nextSearch: string) {
    setLoading(true);
    setError(null);
    setSearch(nextSearch);
  }

  function handleSortChange(nextSort: NonNullable<ListGroupsParams['sortBy']>) {
    setLoading(true);
    setError(null);
    setSortBy(nextSort);
  }

  function handleRetry() {
    setLoading(true);
    setError(null);
    setReloadNonce((n) => n + 1);
  }

  return (
    <div className="cu-groups-stack">
      <Card
        title="Your Groups"
        subtitle="Create circles, manage members, and coordinate calls, events, and expenses."
        actions={
          <div className="cu-groups-actions">
            <Button variant="secondary" size="sm" onClick={onOpenInvites}>
              Join via invite
            </Button>
            <Button variant="primary" size="sm" onClick={() => setCreateOpen(true)}>
              New group
            </Button>
          </div>
        }
      >
        <div className="cu-groups-toolbar">
          <div className="cu-groups-search">
            <Input
              label="Search groups"
              placeholder="Filter by group name..."
              value={search}
              onChange={(e) => handleSearchChange(e.target.value)}
            />
          </div>
          <div className="cu-groups-select-wrap">
            <label className="cu-field-label" htmlFor={sortSelectId}>
              Sort by
            </label>
            <select
              id={sortSelectId}
              className="cu-groups-select"
              value={sortBy}
              onChange={(e) =>
                handleSortChange(e.target.value as NonNullable<ListGroupsParams['sortBy']>)
              }
            >
              <option value="updatedAt">Recently updated</option>
              <option value="createdAt">Newest first</option>
              <option value="name">Name (A-Z)</option>
            </select>
          </div>
        </div>
      </Card>

      {loading && (
        <Card>
          <Spinner size="md" label="Loading groups..." />
        </Card>
      )}

      {!loading && error && (
        <Alert
          tone="danger"
          title="Failed to load groups"
          actions={
            <Button variant="secondary" size="sm" onClick={handleRetry}>
              Retry
            </Button>
          }
        >
          {error}
        </Alert>
      )}

      {!loading && !error && groups.length === 0 && (
        <Card>
          <EmptyState
            icon="G"
            title={search.trim() ? 'No matching groups' : 'No groups yet'}
            description={
              search.trim()
                ? `No groups matched "${search.trim()}". Try clearing the filter.`
                : 'Create your first CircleUp group or accept an invite from a friend.'
            }
            action={
              <div className="cu-groups-actions">
                {search.trim() ? (
                  <Button variant="secondary" size="sm" onClick={() => handleSearchChange('')}>
                    Clear search
                  </Button>
                ) : (
                  <Button variant="primary" size="sm" onClick={() => setCreateOpen(true)}>
                    Create first group
                  </Button>
                )}
              </div>
            }
          />
        </Card>
      )}

      {!loading && !error && groups.length > 0 && (
        <div className="cu-groups-grid">
          {groups.map((group) => {
            const isOwner = user?.id === group.ownerId;
            return (
              <Card
                key={group.id}
                title={group.name}
                actions={
                  isOwner ? (
                    <Badge tone="accent">Owner</Badge>
                  ) : (
                    <Badge tone="neutral">Member</Badge>
                  )
                }
                footer={
                  <div className="cu-groups-actions">
                    <Button variant="primary" size="sm" onClick={() => onOpenGroup(group.id)}>
                      Open group
                    </Button>
                  </div>
                }
              >
                <div className="cu-groups-card-meta">
                  <Badge tone="neutral">
                    {group.memberCount} {group.memberCount === 1 ? 'member' : 'members'}
                  </Badge>
                  <span>Updated {new Date(group.updatedAt).toLocaleDateString()}</span>
                </div>
                <p className="cu-groups-desc">
                  {group.description?.trim() ? group.description : 'No description added yet.'}
                </p>
              </Card>
            );
          })}
        </div>
      )}

      <GroupFormModal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        client={client}
        mode="create"
        onSaved={(created) => {
          setGroups((prev) => [created, ...prev]);
          onOpenGroup(created.id);
        }}
      />
    </div>
  );
}
