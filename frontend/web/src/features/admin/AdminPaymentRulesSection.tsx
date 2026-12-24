import { useEffect, useState, type FormEvent } from 'react';
import { Alert, Badge, Button, Card, Input, Table, type TableColumn } from '../../components/ui/index.ts';
import type { PaymentsClient, PaymentRuleScope, PaymentScopedRule } from '../payments/paymentsClient.ts';
import './admin.css';

interface Props {
  client: PaymentsClient;
}

function formatMaximum(amountPaise: number): string {
  return new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(amountPaise / 100);
}

export function AdminPaymentRulesSection({ client }: Props) {
  const [rows, setRows] = useState<PaymentScopedRule[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [saveError, setSaveError] = useState('');
  const [reload, setReload] = useState(0);
  const [scope, setScope] = useState<PaymentRuleScope>('GLOBAL');
  const [scopeId, setScopeId] = useState('GLOBAL');
  const [paymentsEnabled, setPaymentsEnabled] = useState(false);
  const [maxAmountPaise, setMaxAmountPaise] = useState('1000000');

  useEffect(() => {
    let current = true;
    setLoading(true);
    client.listAdminRules().then((rules) => {
      if (!current) return;
      setRows([...rules].sort((a, b) =>
        a.scope.localeCompare(b.scope) || a.scopeId.localeCompare(b.scopeId)));
      setLoadError('');
    }).catch((error: Error) => {
      if (current) setLoadError(error.message);
    }).finally(() => {
      if (current) setLoading(false);
    });
    return () => { current = false; };
  }, [client, reload]);

  function editRule(rule: PaymentScopedRule) {
    setScope(rule.scope);
    setScopeId(rule.scopeId);
    setPaymentsEnabled(rule.paymentsEnabled);
    setMaxAmountPaise(String(rule.maxAmountPaise));
    setSaveError('');
  }

  function selectScope(next: PaymentRuleScope) {
    setScope(next);
    setScopeId(next === 'GLOBAL' ? 'GLOBAL' : '');
    const global = rows.find((row) => row.scope === 'GLOBAL');
    if (global) {
      setPaymentsEnabled(global.paymentsEnabled);
      setMaxAmountPaise(String(global.maxAmountPaise));
    }
    setSaveError('');
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaveError('');
    const normalizedScopeId = scope === 'GLOBAL' ? 'GLOBAL' : scopeId.trim();
    const maximum = Number(maxAmountPaise);
    if ((scope !== 'GLOBAL' && (!normalizedScopeId || normalizedScopeId.length > 128))
        || !/^[1-9]\d*$/.test(maxAmountPaise) || !Number.isSafeInteger(maximum)) {
      setSaveError('Enter a valid scope ID and a positive whole-number maximum in paise.');
      return;
    }

    setSaving(true);
    try {
      const saved = await client.updateAdminRule(scope, normalizedScopeId, {
        paymentsEnabled,
        maxAmountPaise: maximum,
      });
      setRows((previous) => [...previous.filter(
        (row) => row.scope !== saved.scope || row.scopeId !== saved.scopeId,
      ), saved].sort((a, b) =>
        a.scope.localeCompare(b.scope) || a.scopeId.localeCompare(b.scopeId)));
      setScopeId(saved.scopeId);
      setSaveError('');
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : 'Unable to save payment rules.');
    } finally {
      setSaving(false);
    }
  }

  const columns: TableColumn<PaymentScopedRule>[] = [
    { key: 'scope', header: 'Scope', render: (rule) => rule.scope },
    { key: 'scopeId', header: 'Scope ID', render: (rule) => rule.scopeId },
    {
      key: 'enabled',
      header: 'Payments',
      render: (rule) => (
        <Badge tone={rule.paymentsEnabled ? 'success' : 'danger'}>
          {rule.paymentsEnabled ? 'Enabled' : 'Disabled'}
        </Badge>
      ),
    },
    {
      key: 'maximum',
      header: 'Maximum',
      align: 'right',
      render: (rule) => `${formatMaximum(rule.maxAmountPaise)} (${rule.maxAmountPaise.toLocaleString('en-IN')} paise)`,
    },
    {
      key: 'actions',
      header: 'Actions',
      align: 'right',
      render: (rule) => (
        <Button variant="secondary" size="sm" onClick={() => editRule(rule)}>Edit</Button>
      ),
    },
  ];

  return (
    <div className="cu-admin-content">
      <Card
        title="Payment Rules"
        subtitle="Configure online payment availability and maximum amount by scope. Organization rules override region rules, which override GLOBAL."
        actions={<Button variant="secondary" size="sm" onClick={() => setReload((value) => value + 1)} disabled={loading}>Refresh</Button>}
      >
        <p className="cu-admin-muted">Maximum amounts are entered in INR paise (100 paise = ₹1). Updates are audited by Payment Service.</p>
      </Card>

      {loadError && (
        <Alert
          tone="danger"
          title="Could not load payment rules"
          actions={<Button variant="secondary" size="sm" onClick={() => setReload((value) => value + 1)}>Retry</Button>}
        >
          {loadError}
        </Alert>
      )}

      <Card title="Stored payment rules">
        <div className="cu-admin-desktop-table">
          <Table
            columns={columns}
            rows={rows}
            rowKey={(rule) => `${rule.scope}:${rule.scopeId}`}
            loading={loading}
            emptyTitle="No payment rules stored"
            emptyDescription="Create a GLOBAL rule to enable or disable payments for everyone."
            caption="Stored payment rules"
          />
        </div>
        {!loading && rows.length > 0 && (
          <div className="cu-admin-mobile-list" aria-label="Stored payment rules">
            {rows.map((rule) => (
              <div key={`${rule.scope}:${rule.scopeId}`} className="cu-admin-mobile-card">
                <div className="cu-admin-mobile-head">
                  <strong>{rule.scope} · {rule.scopeId}</strong>
                  <Button variant="secondary" size="sm" onClick={() => editRule(rule)}>Edit</Button>
                </div>
                <dl className="cu-admin-dl">
                  <dt>Payments</dt>
                  <dd>{rule.paymentsEnabled ? 'Enabled' : 'Disabled'}</dd>
                  <dt>Maximum</dt>
                  <dd>{formatMaximum(rule.maxAmountPaise)} ({rule.maxAmountPaise.toLocaleString('en-IN')} paise)</dd>
                </dl>
              </div>
            ))}
          </div>
        )}
      </Card>

      <Card title={`Save ${scope} payment rule`}>
        <form className="cu-admin-content" onSubmit={(event) => void save(event)}>
          <div className="cu-admin-toolbar">
            <div className="cu-admin-select-wrap">
              <label className="cu-field-label" htmlFor="payment-rule-scope">Scope</label>
              <select
                id="payment-rule-scope"
                className="cu-admin-select"
                value={scope}
                onChange={(event) => selectScope(event.target.value as PaymentRuleScope)}
              >
                <option value="GLOBAL">GLOBAL</option>
                <option value="REGION">REGION</option>
                <option value="ORG">ORG</option>
              </select>
            </div>
            {scope !== 'GLOBAL' && (
              <div className="cu-admin-search">
                <Input
                  label={scope === 'REGION' ? 'Region code' : 'Organization ID'}
                  maxLength={128}
                  value={scopeId}
                  onChange={(event) => setScopeId(event.target.value)}
                />
              </div>
            )}
            <div className="cu-admin-search">
              <Input
                label="Maximum amount (INR paise)"
                type="number"
                min="1"
                step="1"
                inputMode="numeric"
                value={maxAmountPaise}
                onChange={(event) => setMaxAmountPaise(event.target.value)}
              />
            </div>
          </div>
          <label>
            <input
              type="checkbox"
              checked={paymentsEnabled}
              onChange={(event) => setPaymentsEnabled(event.target.checked)}
            />{' '}
            Enable online payments for this scope
          </label>
          {saveError && <Alert tone="danger" title="Could not save payment rule">{saveError}</Alert>}
          <div className="cu-admin-actions">
            <Button type="submit" variant="primary" loading={saving} disabled={loading}>
              Save {scope} rule
            </Button>
            <Button type="button" variant="secondary" disabled={saving} onClick={() => selectScope(scope)}>
              Reset
            </Button>
          </div>
        </form>
      </Card>
    </div>
  );
}
