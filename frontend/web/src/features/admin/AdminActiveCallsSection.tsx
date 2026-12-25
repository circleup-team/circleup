import { useCallback, useEffect, useId, useRef, useState } from 'react';
import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  Input,
  Modal,
  Table,
  type TableColumn,
} from '../../components/ui/index.ts';
import type { AdminClient } from './adminClient.ts';
import { formatAdminApiError } from './adminClient.ts';
import {
  ACTIVE_CALLS_LIMIT,
  ACTIVE_CALLS_REFRESH_MS,
  DEFAULT_CALL_FILTERS,
  describeCallScope,
  filterAdminCalls,
  formatElapsed,
  isLongRinging,
  shortId,
  summarizeAdminCalls,
  type AdminCallFilters,
} from './adminCallsLogic.ts';
import type { AdminCallDto, AdminCallStatus, AdminCallType } from './types.ts';
import './admin.css';

export interface AdminActiveCallsSectionProps {
  client: AdminClient;
  /** Reload period; tests and slow links can change it. */
  refreshMs?: number;
}

/** Every ringing or active call on the platform, refreshed while the tab is visible. */
export function AdminActiveCallsSection({
  client,
  refreshMs = ACTIVE_CALLS_REFRESH_MS,
}: AdminActiveCallsSectionProps) {
  const [calls, setCalls] = useState<AdminCallDto[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loadedAt, setLoadedAt] = useState<number | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [filters, setFilters] = useState<AdminCallFilters>(DEFAULT_CALL_FILTERS);
  const [inspectId, setInspectId] = useState<string | null>(null);
  const inFlight = useRef(false);
  const mounted = useRef(true);

  const load = useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setRefreshing(true);
    try {
      const res = await client.listActiveCalls(ACTIVE_CALLS_LIMIT);
      if (!mounted.current) return;
      setCalls(res.items);
      setTotal(res.total);
      setError(null);
      const now = Date.now();
      setLoadedAt(now);
      setNowMs(now);
    } catch (err) {
      if (mounted.current) setError(formatAdminApiError(err, 'Could not load active calls.'));
    } finally {
      inFlight.current = false;
      if (mounted.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [client]);

  useEffect(() => {
    mounted.current = true;
    const first = window.setTimeout(() => void load(), 0);
    return () => {
      mounted.current = false;
      window.clearTimeout(first);
    };
  }, [load]);

  // Elapsed times tick every 5 s; the list itself reloads every refreshMs while visible.
  useEffect(() => {
    const tick = window.setInterval(() => setNowMs(Date.now()), 5_000);
    return () => window.clearInterval(tick);
  }, []);

  useEffect(() => {
    if (!autoRefresh) return undefined;
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void load();
    }, refreshMs);
    return () => window.clearInterval(timer);
  }, [autoRefresh, load, refreshMs]);

  const inspected = inspectId ? calls.find((call) => call.callId === inspectId) ?? null : null;

  return (
    <div className="cu-admin-content">
      <Card
        title="Active Calls"
        subtitle="Ringing and active group calls across the platform, with who is in each one now."
        actions={
          <div className="cu-admin-actions">
            <label className="cu-admin-switch">
              <input
                type="checkbox"
                checked={autoRefresh}
                onChange={(e) => setAutoRefresh(e.target.checked)}
              />
              <span>Auto-refresh ({Math.round(refreshMs / 1000)}s)</span>
            </label>
            <Button
              variant="secondary"
              size="sm"
              loading={refreshing && !loading}
              disabled={loading}
              onClick={() => void load()}
            >
              Refresh
            </Button>
          </div>
        }
      >
        <span className="cu-admin-muted">
          {loadedAt
            ? `Last updated ${new Date(loadedAt).toLocaleTimeString()}.`
            : 'Loading the current calls…'}{' '}
          Calls end on their own when everyone leaves, nobody answers, or they reach the max
          duration (R-CALL-3).
        </span>
      </Card>

      {loading && (
        <Card aria-busy="true" aria-label="Loading active calls">
          <div className="cu-admin-skeleton cu-admin-skeleton-line" />
          <div className="cu-admin-skeleton cu-admin-skeleton-line" />
          <div className="cu-admin-skeleton cu-admin-skeleton-line cu-admin-skeleton-short" />
        </Card>
      )}

      {!loading && error && (
        <Alert
          tone="danger"
          title="Could not load active calls"
          actions={
            <Button variant="secondary" size="sm" onClick={() => void load()}>
              Retry
            </Button>
          }
        >
          {error}
          {calls.length > 0 && ' Showing the last list that loaded.'}
        </Alert>
      )}

      {!loading && (!error || calls.length > 0) && (
        <AdminActiveCallsView
          calls={calls}
          total={total}
          nowMs={nowMs}
          filters={filters}
          onFiltersChange={setFilters}
          onInspect={(call) => setInspectId(call.callId)}
        />
      )}

      <Modal
        open={Boolean(inspected)}
        onClose={() => setInspectId(null)}
        title={inspected ? `${inspected.type === 'VIDEO' ? 'Video' : 'Audio'} call` : 'Call'}
        subtitle={inspected ? `Started ${new Date(inspected.startedAt).toLocaleString()}` : undefined}
        footer={
          <Button variant="primary" onClick={() => setInspectId(null)}>
            Close
          </Button>
        }
      >
        {inspected && <AdminCallDetails call={inspected} nowMs={nowMs} />}
      </Modal>
    </div>
  );
}

export interface AdminActiveCallsViewProps {
  calls: readonly AdminCallDto[];
  total: number;
  nowMs: number;
  filters: AdminCallFilters;
  onFiltersChange: (next: AdminCallFilters) => void;
  onInspect: (call: AdminCallDto) => void;
}

/** Summary tiles, filters and the list of calls. Stateless so it can be rendered in tests. */
export function AdminActiveCallsView({
  calls,
  total,
  nowMs,
  filters,
  onFiltersChange,
  onInspect,
}: AdminActiveCallsViewProps) {
  const statusId = useId();
  const typeId = useId();
  const summary = summarizeAdminCalls(calls, total);
  const visible = filterAdminCalls(calls, filters);
  const filtered =
    filters.status !== 'ALL' || filters.type !== 'ALL' || filters.search.trim() !== '';

  const columns: TableColumn<AdminCallDto>[] = [
    {
      key: 'call',
      header: 'Call',
      render: (call) => (
        <div className="cu-admin-stack">
          <span>
            <Badge tone={call.type === 'VIDEO' ? 'accent' : 'neutral'}>{call.type}</Badge>
            {call.eventId && (
              <>
                {' '}
                <Badge tone="neutral">Event</Badge>
              </>
            )}
          </span>
          <span className="cu-admin-mono cu-admin-id" title={call.callId}>
            {shortId(call.callId)}
          </span>
        </div>
      ),
    },
    {
      key: 'group',
      header: 'Group',
      render: (call) => (
        <span className="cu-admin-mono cu-admin-id" title={call.groupId ?? 'Direct 1:1 call'}>
          {call.groupId ? shortId(call.groupId) : 'Direct'}
        </span>
      ),
    },
    { key: 'status', header: 'Status', render: (call) => <CallStatusBadge call={call} nowMs={nowMs} /> },
    {
      key: 'participants',
      header: 'In call',
      align: 'center',
      render: (call) => (
        <Badge tone={call.participantIds.length > 0 ? 'success' : 'neutral'}>
          {call.participantIds.length}
        </Badge>
      ),
    },
    {
      key: 'caller',
      header: 'Started by',
      render: (call) => (
        <span className="cu-admin-mono cu-admin-id" title={call.startedBy}>
          {shortId(call.startedBy)}
        </span>
      ),
    },
    { key: 'scope', header: 'Region · Org', render: (call) => describeCallScope(call) },
    {
      key: 'elapsed',
      header: 'Running',
      render: (call) => (
        <span title={new Date(call.startedAt).toLocaleString()}>{formatElapsed(call.startedAt, nowMs)}</span>
      ),
    },
    {
      key: 'actions',
      header: 'Actions',
      align: 'right',
      render: (call) => (
        <Button variant="secondary" size="sm" onClick={() => onInspect(call)}>
          Inspect
        </Button>
      ),
    },
  ];

  return (
    <>
      <div className="cu-admin-stats" aria-label="Call totals">
        <StatTile label="Open calls" value={summary.open} />
        <StatTile label="Active" value={summary.active} />
        <StatTile label="Ringing" value={summary.ringing} />
        <StatTile label="Video" value={summary.video} />
        <StatTile label="People in calls" value={summary.participants} />
      </div>

      {total > calls.length && (
        <Alert tone="info" title="List cut short">
          Showing the newest {calls.length} of {total} open calls.
        </Alert>
      )}

      <Card>
        <div className="cu-admin-toolbar">
          <div className="cu-admin-search">
            <Input
              label="Search"
              placeholder="Call, group, user or event ID, region, org…"
              value={filters.search}
              onChange={(e) => onFiltersChange({ ...filters, search: e.target.value })}
            />
          </div>
          <div className="cu-admin-select-wrap">
            <label className="cu-field-label" htmlFor={statusId}>
              Status
            </label>
            <select
              id={statusId}
              className="cu-admin-select"
              value={filters.status}
              onChange={(e) =>
                onFiltersChange({ ...filters, status: e.target.value as 'ALL' | AdminCallStatus })
              }
            >
              <option value="ALL">All statuses</option>
              <option value="ACTIVE">Active</option>
              <option value="RINGING">Ringing</option>
            </select>
          </div>
          <div className="cu-admin-select-wrap">
            <label className="cu-field-label" htmlFor={typeId}>
              Type
            </label>
            <select
              id={typeId}
              className="cu-admin-select"
              value={filters.type}
              onChange={(e) =>
                onFiltersChange({ ...filters, type: e.target.value as 'ALL' | AdminCallType })
              }
            >
              <option value="ALL">Audio and video</option>
              <option value="AUDIO">Audio</option>
              <option value="VIDEO">Video</option>
            </select>
          </div>
        </div>
      </Card>

      {visible.length === 0 ? (
        <Card>
          <EmptyState
            icon="☎"
            title={calls.length === 0 ? 'No calls right now' : 'No calls match the filters'}
            description={
              calls.length === 0
                ? 'Nobody is in a call or being rung. New calls show up on the next refresh.'
                : 'Clear the search or pick another status or type.'
            }
            action={
              filtered && calls.length > 0 ? (
                <Button variant="secondary" size="sm" onClick={() => onFiltersChange(DEFAULT_CALL_FILTERS)}>
                  Clear filters
                </Button>
              ) : undefined
            }
          />
        </Card>
      ) : (
        <>
          <div className="cu-admin-desktop-table">
            <Table columns={columns} rows={visible} rowKey={(call) => call.callId} caption="Active calls" />
          </div>
          <div className="cu-admin-mobile-list" aria-label="Active calls">
            {visible.map((call) => (
              <div key={call.callId} className="cu-admin-mobile-card">
                <div className="cu-admin-mobile-head">
                  <div className="cu-admin-stack">
                    <span>
                      <Badge tone={call.type === 'VIDEO' ? 'accent' : 'neutral'}>{call.type}</Badge>{' '}
                      <CallStatusBadge call={call} nowMs={nowMs} />
                    </span>
                    <span className="cu-admin-mono cu-admin-id">
                      {call.groupId ? `Group ${shortId(call.groupId)}` : 'Direct call'}
                    </span>
                  </div>
                  <Button variant="secondary" size="sm" onClick={() => onInspect(call)}>
                    Inspect
                  </Button>
                </div>
                <div className="cu-admin-mobile-meta">
                  {call.participantIds.length} in call · {formatElapsed(call.startedAt, nowMs)} ·{' '}
                  {describeCallScope(call)}
                </div>
              </div>
            ))}
          </div>
          {filtered && (
            <span className="cu-admin-muted">
              Showing {visible.length} of {calls.length} loaded calls.
            </span>
          )}
        </>
      )}
    </>
  );
}

function CallStatusBadge({ call, nowMs }: { call: AdminCallDto; nowMs: number }) {
  if (call.status === 'ACTIVE') {
    return <Badge tone="success">Active</Badge>;
  }
  return <Badge tone={isLongRinging(call, nowMs) ? 'danger' : 'warning'}>Ringing</Badge>;
}

function StatTile({ label, value }: { label: string; value: number }) {
  return (
    <div className="cu-admin-stat">
      <span className="cu-admin-stat-value">{value}</span>
      <span className="cu-admin-stat-label">{label}</span>
    </div>
  );
}

export function AdminCallDetails({ call, nowMs }: { call: AdminCallDto; nowMs: number }) {
  return (
    <dl className="cu-admin-dl">
      <dt>Call ID</dt>
      <dd className="cu-admin-mono">{call.callId}</dd>
      <dt>Status</dt>
      <dd>
        <CallStatusBadge call={call} nowMs={nowMs} /> for {formatElapsed(call.startedAt, nowMs)}
      </dd>
      {call.groupId ? (
        <>
          <dt>Group ID</dt>
          <dd className="cu-admin-mono">{call.groupId}</dd>
        </>
      ) : (
        <>
          <dt>Scope</dt>
          <dd>Direct (1:1)</dd>
          {call.targetUserId && (
            <>
              <dt>Target user ID</dt>
              <dd className="cu-admin-mono">{call.targetUserId}</dd>
            </>
          )}
        </>
      )}
      <dt>Started by</dt>
      <dd className="cu-admin-mono">{call.startedBy}</dd>
      <dt>Region · Org</dt>
      <dd>{describeCallScope(call)}</dd>
      {call.eventId && (
        <>
          <dt>Event ID</dt>
          <dd className="cu-admin-mono">{call.eventId}</dd>
        </>
      )}
      <dt>In call ({call.participantIds.length})</dt>
      <dd>
        {call.participantIds.length === 0 ? (
          <span className="cu-admin-muted">Nobody has joined yet.</span>
        ) : (
          <ul className="cu-admin-id-list">
            {call.participantIds.map((id) => (
              <li key={id} className="cu-admin-mono">
                {id}
                {id === call.startedBy && ' (caller)'}
              </li>
            ))}
          </ul>
        )}
      </dd>
    </dl>
  );
}
