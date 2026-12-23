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
  type BadgeTone,
  type TableColumn,
} from '../../components/ui/index.ts';
import type { AdminClient } from './adminClient.ts';
import { formatAdminApiError } from './adminClient.ts';
import type { ReportDto, ReportStatus } from './types.ts';
import './admin.css';

export interface AdminReportsSectionProps {
  client: AdminClient;
  initialGroupId?: string;
}

const PAGE_SIZE = 15;

function statusBadgeTone(status: ReportStatus): BadgeTone {
  switch (status) {
    case 'OPEN':
      return 'warning';
    case 'IN_REVIEW':
      return 'accent';
    case 'RESOLVED':
      return 'success';
    case 'DISMISSED':
      return 'neutral';
  }
}

export function AdminReportsSection({ client, initialGroupId = '' }: AdminReportsSectionProps) {
  const statusFilterId = useId();
  const noteInputId = useId();
  const { showToast } = useToast();

  const [reports, setReports] = useState<ReportDto[]>([]);
  const [page, setPage] = useState(0);
  const [totalPages, setTotalPages] = useState(0);
  const [totalElements, setTotalElements] = useState(0);
  const [isLastPage, setIsLastPage] = useState(true);

  const [statusFilter, setStatusFilter] = useState<ReportStatus | 'ALL'>('ALL');
  const [groupIdFilter, setGroupIdFilter] = useState(initialGroupId);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);

  const [pendingAction, setPendingAction] = useState<{
    report: ReportDto;
    targetStatus: ReportStatus;
  } | null>(null);
  const [resolutionNote, setResolutionNote] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    client
      .listReports({
        page,
        size: PAGE_SIZE,
        status: statusFilter === 'ALL' ? undefined : statusFilter,
        groupId: groupIdFilter.trim() || undefined,
      })
      .then((res) => {
        if (!cancelled) {
          setReports(res.content);
          setTotalPages(res.totalPages);
          setTotalElements(res.totalElements);
          setIsLastPage(res.last);
          setError(null);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(formatAdminApiError(err, 'Could not load reports.'));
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
  }, [client, page, statusFilter, groupIdFilter, reloadNonce]);

  function triggerReload() {
    setLoading(true);
    setError(null);
    setReloadNonce((n) => n + 1);
  }

  async function applyStatusUpdate(
    report: ReportDto,
    targetStatus: ReportStatus,
    note?: string,
  ) {
    setBusy(true);
    setActionError(null);
    try {
      const updated = await client.updateReportStatus(report.id, targetStatus, note);
      setReports((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
      setPendingAction(null);
      setResolutionNote('');
      showToast({
        tone: 'success',
        title: 'Report updated',
        message: `Report status set to ${updated.status}.`,
      });
    } catch (err) {
      setActionError(formatAdminApiError(err, 'Unable to update report status.'));
    } finally {
      setBusy(false);
    }
  }

  function renderReportActions(row: ReportDto) {
    const terminal = row.status === 'RESOLVED' || row.status === 'DISMISSED';
    if (terminal) {
      return <span style={{ fontSize: '0.82rem', color: 'var(--text)' }}>Closed</span>;
    }
    return (
      <div className="cu-admin-actions" style={{ justifyContent: 'flex-end' }}>
        {row.status === 'OPEN' && (
          <Button
            variant="secondary"
            size="sm"
            disabled={busy}
            onClick={() => void applyStatusUpdate(row, 'IN_REVIEW')}
          >
            Review
          </Button>
        )}
        <Button
          variant="primary"
          size="sm"
          disabled={busy}
          onClick={() => {
            setResolutionNote('');
            setPendingAction({ report: row, targetStatus: 'RESOLVED' });
          }}
        >
          Action
        </Button>
        <Button
          variant="ghost"
          size="sm"
          disabled={busy}
          onClick={() => {
            setResolutionNote('');
            setPendingAction({ report: row, targetStatus: 'DISMISSED' });
          }}
        >
          Dismiss
        </Button>
      </div>
    );
  }

  const columns: TableColumn<ReportDto>[] = [
    {
      key: 'reason',
      header: 'Reason & Details',
      render: (row) => (
        <div>
          <div style={{ fontWeight: 600 }}>{row.reason}</div>
          {row.details && (
            <div style={{ fontSize: '0.84rem', color: 'var(--text)', marginTop: 2 }}>
              {row.details}
            </div>
          )}
        </div>
      ),
    },
    {
      key: 'target',
      header: 'Target',
      render: (row) => (
        <div className="cu-admin-mono">
          {row.groupId && <div>Group: {row.groupId}</div>}
          {row.targetUserId && <div>User: {row.targetUserId}</div>}
          <div>Reporter: {row.reporterId}</div>
        </div>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      render: (row) => <Badge tone={statusBadgeTone(row.status)}>{row.status}</Badge>,
    },
    {
      key: 'created',
      header: 'Reported',
      render: (row) => new Date(row.createdAt).toLocaleString(),
    },
    {
      key: 'actions',
      header: 'Actions',
      align: 'right',
      render: renderReportActions,
    },
  ];

  return (
    <div className="cu-admin-content">
      <Card
        title="Reports Queue"
        subtitle="Review, action, or dismiss user-submitted reports against groups and members."
        actions={
          <Button variant="secondary" size="sm" onClick={triggerReload}>
            Refresh
          </Button>
        }
      >
        <div className="cu-admin-toolbar">
          <div className="cu-admin-select-wrap">
            <label className="cu-field-label" htmlFor={statusFilterId}>
              Status
            </label>
            <select
              id={statusFilterId}
              className="cu-admin-select"
              value={statusFilter}
              onChange={(e) => {
                setLoading(true);
                setPage(0);
                setStatusFilter(e.target.value as ReportStatus | 'ALL');
              }}
            >
              <option value="ALL">All statuses</option>
              <option value="OPEN">OPEN</option>
              <option value="IN_REVIEW">IN_REVIEW</option>
              <option value="RESOLVED">RESOLVED</option>
              <option value="DISMISSED">DISMISSED</option>
            </select>
          </div>

          <div className="cu-admin-search">
            <Input
              label="Filter by group ID"
              placeholder="Optional group UUID..."
              value={groupIdFilter}
              onChange={(e) => {
                setLoading(true);
                setPage(0);
                setGroupIdFilter(e.target.value);
              }}
            />
          </div>
        </div>
      </Card>

      {actionError && (
        <Alert tone="danger" title="Report update failed" onDismiss={() => setActionError(null)}>
          {actionError}
        </Alert>
      )}

      {loading && (
        <Card aria-busy="true" aria-label="Loading reports">
          <div className="cu-admin-skeleton cu-admin-skeleton-line" />
          <div className="cu-admin-skeleton cu-admin-skeleton-line" />
          <div className="cu-admin-skeleton cu-admin-skeleton-line cu-admin-skeleton-short" />
        </Card>
      )}

      {!loading && error && (
        <Alert
          tone="danger"
          title="Could not load reports queue"
          actions={
            <Button variant="secondary" size="sm" onClick={triggerReload}>
              Retry
            </Button>
          }
        >
          {error}
        </Alert>
      )}

      {!loading && !error && reports.length === 0 && (
        <Card>
          <EmptyState
            icon="R"
            title="No reports in queue"
            description="No moderation reports matched the current status or group filters."
            action={
              (statusFilter !== 'ALL' || groupIdFilter.trim()) && (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    setLoading(true);
                    setPage(0);
                    setStatusFilter('ALL');
                    setGroupIdFilter('');
                  }}
                >
                  Clear filters
                </Button>
              )
            }
          />
        </Card>
      )}

      {!loading && !error && reports.length > 0 && (
        <>
          <div className="cu-admin-desktop-table">
            <Table
              columns={columns}
              rows={reports}
              rowKey={(row) => row.id}
              caption="Moderation reports queue"
            />
          </div>

          <div className="cu-admin-mobile-list" aria-label="Moderation reports">
            {reports.map((row) => (
              <div key={row.id} className="cu-admin-mobile-card">
                <div className="cu-admin-mobile-head">
                  <div style={{ fontWeight: 600, color: 'var(--text-h)' }}>{row.reason}</div>
                  <Badge tone={statusBadgeTone(row.status)}>{row.status}</Badge>
                </div>
                {row.details && <div className="cu-admin-mobile-meta">{row.details}</div>}
                <div className="cu-admin-mono">
                  {row.groupId && <div>Group: {row.groupId}</div>}
                  {row.targetUserId && <div>User: {row.targetUserId}</div>}
                  <div>Reporter: {row.reporterId}</div>
                </div>
                <div className="cu-admin-mobile-meta">
                  Reported {new Date(row.createdAt).toLocaleString()}
                </div>
                {renderReportActions(row)}
              </div>
            ))}
          </div>

          {totalPages > 1 && (
            <Card>
              <div className="cu-admin-pagination">
                <span style={{ fontSize: '0.86rem', color: 'var(--text)' }}>
                  Page {page + 1} of {totalPages} ({totalElements} reports)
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
        open={Boolean(pendingAction)}
        onClose={() => setPendingAction(null)}
        title={
          pendingAction?.targetStatus === 'RESOLVED' ? 'Action & resolve report' : 'Dismiss report'
        }
        subtitle={
          pendingAction ? `Update status to ${pendingAction.targetStatus} and record audit entry.` : undefined
        }
        footer={
          <>
            <Button variant="secondary" onClick={() => setPendingAction(null)} disabled={busy}>
              Cancel
            </Button>
            <Button
              variant="primary"
              loading={busy}
              onClick={() => {
                if (pendingAction) {
                  void applyStatusUpdate(
                    pendingAction.report,
                    pendingAction.targetStatus,
                    resolutionNote,
                  );
                }
              }}
            >
              Confirm {pendingAction?.targetStatus}
            </Button>
          </>
        }
      >
        <div className="cu-field">
          <label className="cu-field-label" htmlFor={noteInputId}>
            Resolution note (optional)
          </label>
          <textarea
            id={noteInputId}
            className="cu-admin-textarea"
            maxLength={1000}
            placeholder="Summary saved in the audit log..."
            value={resolutionNote}
            onChange={(e) => setResolutionNote(e.target.value)}
          />
        </div>
      </Modal>
    </div>
  );
}
