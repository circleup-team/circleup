import { useEffect, useState } from 'react';
import { Alert, Badge, Button, Card, Input, Modal, Table, type TableColumn } from '../../components/ui/index.ts';
import type { UserSummaryDto as User } from '../../shared/auth/types.ts';
import type { AccountAdmin, UserChange, UsersPage } from './accountAdmin.ts';
import { formatAdminApiError } from './adminClient.ts';

interface Confirmation {
  user: User;
  action: string;
  change: UserChange;
}

export function AdminUsersSection({ client, selfId }: { client: AccountAdmin; selfId: string }) {
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState({ query: '', page: 0 });
  const [data, setData] = useState<UsersPage | null>(null);
  const [error, setError] = useState('');
  const [pending, setPending] = useState<Confirmation | null>(null);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState('');

  useEffect(() => {
    let active = true;
    client.users(filter.query, filter.page).then(
      result => { if (active) setData(result); },
      reason => { if (active) setError(formatAdminApiError(reason, 'Could not load users.')); },
    );
    return () => { active = false; };
  }, [client, filter]);

  function load(page: number, query = filter.query) {
    setData(null);
    setNotice('');
    setError('');
    setFilter({ page, query });
  }

  async function confirm() {
    if (!pending || saving || pending.user.id === selfId) return;
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const updated = await client.changeUser(pending.user.id, pending.change);
      setData(current => current && ({
        ...current, items: current.items.map(row => row.id === updated.id ? updated : row),
      }));
      setNotice(updated.email + ' updated. Role ' + updated.role + ', status ' + updated.status + '.');
    } catch (reason) {
      setError(formatAdminApiError(reason, 'Could not update user.'));
    } finally {
      setSaving(false);
      setPending(null);
    }
  }

  function actions(user: User) {
    if (user.id === selfId) return <Badge tone="accent">Your account</Badge>;
    const block = user.status === 'ACTIVE';
    const promote = user.role === 'USER';
    const statusAction = block ? 'Block' : 'Unblock';
    const roleAction = promote ? 'Make admin' : 'Remove admin';
    return (
      <div className="cu-admin-actions">
        <Button size="sm" variant={block ? 'danger' : 'secondary'} onClick={() =>
          setPending({ user, action: statusAction, change: { status: block ? 'BLOCKED' : 'ACTIVE' } })}>
          {statusAction}
        </Button>
        <Button size="sm" variant="secondary" onClick={() =>
          setPending({ user, action: roleAction, change: { role: promote ? 'ADMIN' : 'USER' } })}>
          {roleAction}
        </Button>
      </div>
    );
  }

  const columns: TableColumn<User>[] = [
    { key: 'name', header: 'Account', render: user => (
      <div style={{ overflowWrap: 'anywhere' }}>
        <strong>{user.name}</strong>
        <div>{user.email}</div>
        <div className="cu-admin-muted">{user.phone}</div>
      </div>
    ) },
    { key: 'region', header: 'Region / Org', render: user => <>{user.region} · {user.orgId || 'No org'}</> },
    { key: 'role', header: 'Access', render: user => (
      <div className="cu-admin-stack">
        {user.role}
        <Badge tone={user.status === 'ACTIVE' ? 'success' : 'warning'}>{user.status}</Badge>
      </div>
    ) },
    { key: 'actions', header: 'Actions', render: actions },
  ];

  return (
    <Card title="Users" subtitle="Search accounts, manage access and assign administrators.">
      <div className="cu-admin-content">
        <form className="cu-admin-toolbar" onSubmit={event => {
          event.preventDefault();
          load(0, search.trim());
        }}>
          <div className="cu-admin-search">
            <Input label="Search users" type="search" value={search}
              onChange={event => setSearch(event.target.value)} placeholder="Name, email or phone" />
          </div>
          <Button type="submit" variant="primary">Search</Button>
          <Button type="button" variant="secondary" onClick={() => { setSearch(''); load(0, ''); }}>Reset</Button>
        </form>
        {error && <Alert tone="danger" title="User request failed"
          actions={<Button onClick={() => load(filter.page)}>Reload users</Button>}>{error}</Alert>}
        {notice && <p role="status">{notice}</p>}
        {!data && !error && <p role="status">Loading users…</p>}
        {data && (
          <>
            {data.items.length === 0 ? <p role="status">No matching users.</p> : (
              <>
                <div className="cu-admin-desktop-table">
                  <Table columns={columns} rows={data.items} rowKey={row => row.id} caption="User accounts" />
                </div>
                <div className="cu-admin-mobile-list">
                  {data.items.map(user => (
                    <div key={user.id} className="cu-admin-mobile-card">
                      {columns.map(column => <div key={column.key}>{column.render(user)}</div>)}
                    </div>
                  ))}
                </div>
              </>
            )}
            <div className="cu-admin-actions">
              <Button disabled={data.page === 0} onClick={() => load(data.page - 1)}>Previous</Button>
              <span>Page {data.page + 1} · {data.total} accounts</span>
              <Button disabled={(data.page + 1) * data.size >= data.total}
                onClick={() => load(data.page + 1)}>Next</Button>
            </div>
          </>
        )}
      </div>
      <Modal open={!!pending} title={pending?.action ?? 'Confirm change'}
        onClose={() => { if (!saving) setPending(null); }}
        footer={<>
          <Button disabled={saving} onClick={() => setPending(null)}>Cancel</Button>
          <Button variant="primary" loading={saving} onClick={confirm}>Confirm</Button>
        </>}>
        {pending && <p>{pending.action} for <strong>{pending.user.email}</strong>?
          {pending.action === 'Block' && ' This revokes all active sessions.'}
          {pending.action === 'Make admin' && ' This grants access to all administration tools.'}
        </p>}
      </Modal>
    </Card>
  );
}
