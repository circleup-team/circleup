import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Alert, Badge, Button, Card, EmptyState, Input, Spinner, Table, type TableColumn } from '../../components/ui/index.ts';
import { useAuth } from '../../shared/auth/index.ts';
import type { GroupMemberDto } from '../groups/types.ts';
import { createPaymentsClient, type PaymentDirection, type PaymentEntry } from './paymentsClient.ts';
import { clockOptions } from '../../shared/preferences/index.ts';

interface Props {
  groupId: string;
  members: readonly Pick<GroupMemberDto, 'userId' | 'displayName'>[];
  currentUserId?: string;
}

const PAGE_SIZE = 50;

function formatAmount(entry: PaymentEntry): string {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: entry.currency,
  }).format(entry.amountPaise / 100);
}

function formatDate(value: string | null): string {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString(undefined, clockOptions());
}

export function GroupPaymentsPanel({ groupId, members, currentUserId }: Props) {
  const { authorizedFetch, apiBaseUrl } = useAuth();
  const client = useMemo(
    () => createPaymentsClient(authorizedFetch, apiBaseUrl),
    [authorizedFetch, apiBaseUrl],
  );
  const [rows, setRows] = useState<PaymentEntry[]>([]);
  const [direction, setDirection] = useState<PaymentDirection>('ALL');
  const [receiptDraft, setReceiptDraft] = useState('');
  const [receiptFilter, setReceiptFilter] = useState('');
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let current = true;
    setLoading(true);
    setError('');
    client.listGroupPayments(groupId, {
      direction,
      receiptNumber: receiptFilter,
      limit: PAGE_SIZE,
      offset: 0,
    }).then((result) => {
      if (current) setRows(result);
    }).catch((loadError: Error) => {
      if (current) setError(loadError.message);
    }).finally(() => {
      if (current) setLoading(false);
    });
    return () => { current = false; };
  }, [client, direction, groupId, receiptFilter, reload]);

  async function loadMore() {
    setLoadingMore(true);
    setError('');
    try {
      const next = await client.listGroupPayments(groupId, {
        direction,
        receiptNumber: receiptFilter,
        limit: PAGE_SIZE,
        offset: rows.length,
      });
      setRows((previous) => [...previous, ...next]);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : 'Unable to load more payments.');
    } finally {
      setLoadingMore(false);
    }
  }

  function applyFilters(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setReceiptFilter(receiptDraft.trim());
    setReload((value) => value + 1);
  }

  function userName(userId: string): string {
    if (userId === currentUserId) return 'You';
    return members.find((member) => member.userId === userId)?.displayName || userId;
  }

  const columns: TableColumn<PaymentEntry>[] = [
    { key: 'date', header: 'Date', render: (entry) => formatDate(entry.createdAt) },
    { key: 'from', header: 'From', render: (entry) => userName(entry.payerId) },
    { key: 'to', header: 'To', render: (entry) => userName(entry.payeeId) },
    { key: 'amount', header: 'Amount', align: 'right', render: formatAmount },
    { key: 'status', header: 'Status', render: (entry) => entry.status },
    { key: 'receipt', header: 'Receipt', render: (entry) => entry.receiptNumber || '—' },
  ];

  return (
    <div className="cu-groups-stack">
      <Card
        title="Payments"
        subtitle="Only your own transactions are shown."
        actions={<Button variant="secondary" size="sm" onClick={() => setReload((value) => value + 1)} disabled={loading}>Refresh</Button>}
      >
        <form className="cu-groups-actions" onSubmit={applyFilters}>
          <label className="cu-field">
            <span className="cu-field-label">Direction</span>
            <select className="cu-admin-select" value={direction} onChange={(event) => setDirection(event.target.value as PaymentDirection)}>
              <option value="ALL">All payments</option>
              <option value="SENT">Sent</option>
              <option value="RECEIVED">Received</option>
            </select>
          </label>
          <Input
            label="Receipt number"
            value={receiptDraft}
            onChange={(event) => setReceiptDraft(event.target.value)}
          />
          <Button type="submit" variant="secondary" size="sm">Apply filters</Button>
        </form>
      </Card>

      {error && (
        <Alert
          tone="danger"
          title="Payment history unavailable"
          actions={<Button variant="secondary" size="sm" onClick={() => setReload((value) => value + 1)}>Retry</Button>}
        >
          {error}
        </Alert>
      )}
      <div className="cu-groups-desktop-table">
        <Table
          columns={columns}
          rows={rows}
          rowKey={(entry) => entry.paymentId}
          loading={loading}
          emptyTitle="No payments yet"
          emptyDescription="Completed and in-progress payments will appear here."
          caption="Group payment history"
        />
      </div>
      <div className="cu-groups-mobile-list" aria-label="Group payment history">
        {loading && <Spinner size="sm" label="Loading payments..." />}
        {!loading && !error && rows.length === 0 && (
          <EmptyState
            title="No payments yet"
            description="Completed and in-progress payments will appear here."
          />
        )}
        {!loading &&
          rows.map((entry) => (
            <div key={entry.paymentId} className="cu-groups-mobile-card">
              <div className="cu-groups-mobile-card-head">
                <strong>{formatAmount(entry)}</strong>
                <Badge tone="neutral">{entry.status}</Badge>
              </div>
              <div>
                {userName(entry.payerId)} → {userName(entry.payeeId)}
              </div>
              <div className="cu-groups-mobile-card-meta">
                {formatDate(entry.createdAt)}
                {entry.receiptNumber && ` · Receipt ${entry.receiptNumber}`}
              </div>
            </div>
          ))}
      </div>
      {!loading && rows.length >= PAGE_SIZE && (
        <Button variant="secondary" onClick={() => void loadMore()} loading={loadingMore}>
          Load more payments
        </Button>
      )}
    </div>
  );
}
