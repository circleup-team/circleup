import { useEffect, useId, useState } from 'react';
import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  Input,
  Modal,
  Table,
  useToast,
  type TableColumn,
} from '../../components/ui/index.ts';
import type { AdminClient } from './adminClient.ts';
import { formatAdminApiError } from './adminClient.ts';
import type { AdminGroupDto } from './types.ts';
import './admin.css';

export interface AdminGroupsSectionProps {
  client: AdminClient;
  onViewGroupReports: (groupId: string) => void;
}

const PAGE_SIZE = 15;

export function AdminGroupsSection({ client, onViewGroupReports }: AdminGroupsSectionProps) {
  const statusSelectId = useId();
  const sortSelectId = useId();
  const reasonInputId = useId();
  const { showToast } = useToast();

  const [groups, setGroups] = useState<AdminGroupDto[]>([]);
  const [page, setPage] = useState(0);
  const [totalPages, setTotalPages] = useState(0);
  const [totalElements, setTotalElements] = useState(0);
  const [isLastPage, setIsLastPage] = useState(true);

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'frozen'>('all');
  const [sortBy, setSortBy] = useState<'updatedAt' | 'createdAt' | 'name'>('updatedAt');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);

  const [inspectTarget, setInspectTarget] = useState<AdminGroupDto | null>(null);
  const [freezeTarget, setFreezeTarget] = useState<AdminGroupDto | null>(null);
  const [freezeReason, setFreezeReason] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<AdminGroupDto | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const frozenParam =
      statusFilter === 'all' ? undefined : statusFilter === 'frozen';

    client
      .listGroups({
        page,
        size: PAGE_SIZE,
        sortBy,
        sortDir: sortBy === 'name' ? 'asc' : 'desc',
        search,
        frozen: frozenParam,
      })
      .then((res) => {
        if (!cancelled) {
          setGroups(res.content);
          setTotalPages(res.totalPages);
          setTotalElements(res.totalElements);
          setIsLastPage(res.last);
          setError(null);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(formatAdminApiError(err, 'Could not load groups.'));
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
  }, [client, page, search, statusFilter, sortBy, reloadNonce]);

  function triggerReload() {
    setLoading(true);
    setError(null);
    setReloadNonce((n) => n + 1);
  }

  async function handleFreezeConfirm() {
    if (!freezeTarget) return;
    setBusy(true);
    setActionError(null);
    try {
      const updated = await client.freezeGroup(freezeTarget.id, freezeReason);
      setGroups((prev) => prev.map((g) => (g.id === updated.id ? updated : g)));
      if (inspectTarget?.id === updated.id) {
        setInspectTarget(updated);
      }
      setFreezeTarget(null);
      setFreezeReason('');
      showToast({
        tone: 'warning',
        title: 'Group frozen',
        message: `"${updated.name}" is now frozen.`,
      });
    } catch (err) {
      setActionError(formatAdminApiError(err, 'Unable to freeze group.'));
    } finally {
      setBusy(false);
    }
  }

  async function handleUnfreeze(group: AdminGroupDto) {
    setBusy(true);
    setActionError(null);
    try {
      const updated = await client.unfreezeGroup(group.id);
      setGroups((prev) => prev.map((g) => (g.id === updated.id ? updated : g)));
      if (inspectTarget?.id === updated.id) {
        setInspectTarget(updated);
      }
      showToast({
        tone: 'success',
        title: 'Group unfrozen',
        message: `"${updated.name}" is active again.`,
      });
    } catch (err) {
      setActionError(formatAdminApiError(err, 'Unable to unfreeze group.'));
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteConfirm() {
    if (!deleteTarget) return;
    setBusy(true);
    setActionError(null);
    try {
      await client.deleteGroup(deleteTarget.id);
      if (inspectTarget?.id === deleteTarget.id) {
        setInspectTarget(null);
      }
      const deletedName = deleteTarget.name;
      setDeleteTarget(null);
      showToast({
        tone: 'info',
        title: 'Group deleted',
        message: `"${deletedName}" was deleted by admin.`,
      });
      triggerReload();
    } catch (err) {
      setActionError(formatAdminApiError(err, 'Unable to delete group.'));
    } finally {
      setBusy(false);
    }
  }

  const columns: TableColumn<AdminGroupDto>[] = [
    {
      key: 'name',
      header: 'Group',
      render: (row) => (
        <div>
          <div style={{ fontWeight: 600 }}>{row.name}</div>
          <div className="cu-admin-mono">{row.id}</div>
        </div>
      ),
    },
    {
      key: 'owner',
      header: 'Owner',
      render: (row) => <span className="cu-admin-mono">{row.ownerId}</span>,
    },
    {
      key: 'members',
      header: 'Members',
      align: 'center',
      render: (row) => <Badge tone="neutral">{row.memberCount}</Badge>,
    },
    {
      key: 'reports',
      header: 'Open Reports',
      align: 'center',
      render: (row) => (
        <Badge tone={row.openReportCount > 0 ? 'warning' : 'neutral'}>
          {row.openReportCount}
        </Badge>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      render: (row) =>
        row.frozen ? (
          <Badge tone="danger">Frozen</Badge>
        ) : (
          <Badge tone="success">Active</Badge>
        ),
    },
    {
      key: 'actions',
      header: 'Actions',
      align: 'right',
      render: (row) => (
        <div className="cu-admin-actions" style={{ justifyContent: 'flex-end' }}>
          <Button variant="secondary" size="sm" onClick={() => setInspectTarget(row)}>
            Inspect
          </Button>
          {row.frozen ? (
            <Button
              variant="secondary"
              size="sm"
              disabled={busy}
              onClick={() => void handleUnfreeze(row)}
            >
              Unfreeze
            </Button>
          ) : (
            <Button
              variant="secondary"
              size="sm"
              disabled={busy}
              onClick={() => {
                setFreezeReason('');
                setFreezeTarget(row);
              }}
            >
              Freeze
            </Button>
          )}
          <Button
            variant="danger"
            size="sm"
            disabled={busy}
            onClick={() => setDeleteTarget(row)}
          >
            Delete
          </Button>
        </div>
      ),
    },
  ];

  return (
    <div className="cu-admin-content">
      <Card
        title="Groups Moderation"
        subtitle="Inspect groups across the platform, freeze abusive groups, or force-delete."
        actions={
          <Button variant="secondary" size="sm" onClick={triggerReload}>
            Refresh
          </Button>
        }
      >
        <div className="cu-admin-toolbar">
          <div className="cu-admin-search">
            <Input
              label="Search groups"
              placeholder="Filter by group name..."
              value={search}
              onChange={(e) => {
                setLoading(true);
                setPage(0);
                setSearch(e.target.value);
              }}
            />
          </div>

          <div className="cu-admin-select-wrap">
            <label className="cu-field-label" htmlFor={statusSelectId}>
              Status
            </label>
            <select
              id={statusSelectId}
              className="cu-admin-select"
              value={statusFilter}
              onChange={(e) => {
                setLoading(true);
                setPage(0);
                setStatusFilter(e.target.value as 'all' | 'active' | 'frozen');
              }}
            >
              <option value="all">All statuses</option>
              <option value="active">Active only</option>
              <option value="frozen">Frozen only</option>
            </select>
          </div>

          <div className="cu-admin-select-wrap">
            <label className="cu-field-label" htmlFor={sortSelectId}>
              Sort by
            </label>
            <select
              id={sortSelectId}
              className="cu-admin-select"
              value={sortBy}
              onChange={(e) => {
                setLoading(true);
                setPage(0);
                setSortBy(e.target.value as 'updatedAt' | 'createdAt' | 'name');
              }}
            >
              <option value="updatedAt">Recently updated</option>
              <option value="createdAt">Newest first</option>
              <option value="name">Name (A-Z)</option>
            </select>
          </div>
        </div>
      </Card>

      {actionError && (
        <Alert tone="danger" title="Group action failed" onDismiss={() => setActionError(null)}>
          {actionError}
        </Alert>
      )}

      {loading && (
        <Card aria-busy="true" aria-label="Loading groups">
          <div className="cu-admin-skeleton cu-admin-skeleton-line" />
          <div className="cu-admin-skeleton cu-admin-skeleton-line" />
          <div className="cu-admin-skeleton cu-admin-skeleton-line cu-admin-skeleton-short" />
        </Card>
      )}

      {!loading && error && (
        <Alert
          tone="danger"
          title="Could not load admin groups"
          actions={
            <Button variant="secondary" size="sm" onClick={triggerReload}>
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
            title="No groups match filters"
            description="Try clearing the search term or switching the status filter."
            action={
              (search.trim() || statusFilter !== 'all') && (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    setLoading(true);
                    setPage(0);
                    setSearch('');
                    setStatusFilter('all');
                  }}
                >
                  Reset filters
                </Button>
              )
            }
          />
        </Card>
      )}

      {!loading && !error && groups.length > 0 && (
        <>
          <div className="cu-admin-desktop-table">
            <Table
              columns={columns}
              rows={groups}
              rowKey={(row) => row.id}
              caption="Admin groups table"
            />
          </div>

          <div className="cu-admin-mobile-list" aria-label="Admin groups">
            {groups.map((row) => (
              <div key={row.id} className="cu-admin-mobile-card">
                <div className="cu-admin-mobile-head">
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontWeight: 600, color: 'var(--text-h)' }}>{row.name}</div>
                    <div className="cu-admin-mono">{row.id}</div>
                  </div>
                  {row.frozen ? (
                    <Badge tone="danger">Frozen</Badge>
                  ) : (
                    <Badge tone="success">Active</Badge>
                  )}
                </div>
                <div className="cu-admin-mobile-meta">
                  Owner: <span className="cu-admin-mono">{row.ownerId}</span>
                </div>
                <div className="cu-admin-actions">
                  <Badge tone="neutral">{row.memberCount} members</Badge>
                  <Badge tone={row.openReportCount > 0 ? 'warning' : 'neutral'}>
                    {row.openReportCount} open reports
                  </Badge>
                </div>
                <div className="cu-admin-actions">
                  <Button variant="secondary" size="sm" onClick={() => setInspectTarget(row)}>
                    Inspect
                  </Button>
                  {row.frozen ? (
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={busy}
                      onClick={() => void handleUnfreeze(row)}
                    >
                      Unfreeze
                    </Button>
                  ) : (
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={busy}
                      onClick={() => {
                        setFreezeReason('');
                        setFreezeTarget(row);
                      }}
                    >
                      Freeze
                    </Button>
                  )}
                  <Button
                    variant="danger"
                    size="sm"
                    disabled={busy}
                    onClick={() => setDeleteTarget(row)}
                  >
                    Delete
                  </Button>
                </div>
              </div>
            ))}
          </div>

          {totalPages > 1 && (
            <Card>
              <div className="cu-admin-pagination">
                <span style={{ fontSize: '0.86rem', color: 'var(--text)' }}>
                  Page {page + 1} of {totalPages} ({totalElements} groups)
                </span>
                <div className="cu-admin-actions">
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={page === 0}
                    onClick={() => {
                      setLoading(true);
                      setPage((p) => Math.max(0, p - 1));
                    }}
                  >
                    Previous
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={isLastPage}
                    onClick={() => {
                      setLoading(true);
                      setPage((p) => p + 1);
                    }}
                  >
                    Next
                  </Button>
                </div>
              </div>
            </Card>
          )}
        </>
      )}

      <Modal
        open={Boolean(inspectTarget)}
        onClose={() => setInspectTarget(null)}
        title={inspectTarget?.name ?? 'Inspect group'}
        subtitle={inspectTarget?.description?.trim() ? inspectTarget.description : 'No description'}
        footer={
          inspectTarget && (
            <>
              <Button
                variant="secondary"
                onClick={() => {
                  const groupId = inspectTarget.id;
                  setInspectTarget(null);
                  onViewGroupReports(groupId);
                }}
              >
                View group reports ({inspectTarget.openReportCount})
              </Button>
              <Button variant="primary" onClick={() => setInspectTarget(null)}>
                Close
              </Button>
            </>
          )
        }
      >
        {inspectTarget && (
          <dl className="cu-admin-dl">
            <dt>Group ID</dt>
            <dd className="cu-admin-mono">{inspectTarget.id}</dd>
            <dt>Owner ID</dt>
            <dd className="cu-admin-mono">{inspectTarget.ownerId}</dd>
            <dt>Status</dt>
            <dd>{inspectTarget.frozen ? 'Frozen' : 'Active'}</dd>
            {inspectTarget.frozen && (
              <>
                <dt>Frozen at</dt>
                <dd>
                  {inspectTarget.frozenAt
                    ? new Date(inspectTarget.frozenAt).toLocaleString()
                    : '—'}
                </dd>
                <dt>Freeze reason</dt>
                <dd>{inspectTarget.frozenReason ?? '—'}</dd>
              </>
            )}
            <dt>Members</dt>
            <dd>{inspectTarget.memberCount}</dd>
            <dt>Open reports</dt>
            <dd>{inspectTarget.openReportCount}</dd>
            <dt>Created</dt>
            <dd>{new Date(inspectTarget.createdAt).toLocaleString()}</dd>
            <dt>Updated</dt>
            <dd>{new Date(inspectTarget.updatedAt).toLocaleString()}</dd>
          </dl>
        )}
      </Modal>

      <Modal
        open={Boolean(freezeTarget)}
        onClose={() => setFreezeTarget(null)}
        title="Freeze group"
        subtitle={
          freezeTarget
            ? `Block edits, new invites, and ownership transfers for "${freezeTarget.name}".`
            : undefined
        }
        footer={
          <>
            <Button variant="secondary" onClick={() => setFreezeTarget(null)} disabled={busy}>
              Cancel
            </Button>
            <Button variant="danger" loading={busy} onClick={() => void handleFreezeConfirm()}>
              Confirm freeze
            </Button>
          </>
        }
      >
        <div className="cu-field">
          <label className="cu-field-label" htmlFor={reasonInputId}>
            Moderation reason (optional)
          </label>
          <textarea
            id={reasonInputId}
            className="cu-admin-textarea"
            maxLength={500}
            placeholder="Reason shown in audit log..."
            value={freezeReason}
            onChange={(e) => setFreezeReason(e.target.value)}
          />
        </div>
      </Modal>

      <Modal
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        title="Delete group as admin"
        subtitle={deleteTarget ? `Permanently delete "${deleteTarget.name}"?` : undefined}
        footer={
          <>
            <Button variant="secondary" onClick={() => setDeleteTarget(null)} disabled={busy}>
              Cancel
            </Button>
            <Button variant="danger" loading={busy} onClick={() => void handleDeleteConfirm()}>
              Delete group
            </Button>
          </>
        }
      >
        <p style={{ margin: 0, lineHeight: 1.5 }}>
          Deletes the group, removes all memberships, clears caches, and triggers downstream
          cleanup for location shares, media, and scheduled events.
        </p>
      </Modal>
    </div>
  );
}
