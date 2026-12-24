import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import './expenses.css';
import { Alert, Button, Input, Modal } from '../../components/ui/index.ts';
import { useAuth } from '../../shared/auth/index.ts';
import type { GroupMemberDto } from '../groups/types.ts';
import { createExpensesClient, type Debt, type ExpenseDraft, type SplitMode } from './expensesClient.ts';

interface Props {
  groupId: string;
  members: GroupMemberDto[];
}

type ExpenseClient = ReturnType<typeof createExpensesClient>;

function money(amount: number, currency = 'INR') {
  return new Intl.NumberFormat('en-IN', { style: 'currency', currency }).format(amount);
}

function ExpenseForm({ members, onSave, busy }: {
  members: GroupMemberDto[];
  onSave: (draft: ExpenseDraft) => void;
  busy: boolean;
}) {
  const [mode, setMode] = useState<SplitMode>('EQUAL');
  const [excluded, setExcluded] = useState<Record<string, boolean>>({});
  const [shares, setShares] = useState<Record<string, string>>({});
  const selected = members.filter((member) => !excluded[member.userId]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    onSave({
      title: String(data.get('title')).trim(),
      amount: String(data.get('amount')),
      splitType: mode,
      participants: selected.map(({ userId }) => ({
        userId,
        ...(mode === 'AMOUNT' ? { amount: shares[userId] } : {}),
        ...(mode === 'PERCENT' ? { percent: shares[userId] } : {}),
      })),
    });
  }

  return (
    <form className="cu-groups-stack cu-expenses" onSubmit={submit}>
      <Input label="Title" name="title" required maxLength={160} />
      <Input label="Amount (₹)" name="amount" type="number" required min="0.01" step="0.01" />
      <label>
        Split method{' '}
        <select value={mode} onChange={(event) => {
          setMode(event.target.value as SplitMode);
          setShares({});
        }}>
          <option value="EQUAL">Equal</option>
          <option value="AMOUNT">Exact amounts</option>
          <option value="PERCENT">Percentages</option>
        </select>
      </label>
      <fieldset className="cu-groups-stack cu-expenses">
        <legend>Split with</legend>
        {members.map((member) => {
          const { userId } = member;
          const name = member.displayName || 'Unknown member';
          return (
            <div key={userId}>
              <label>
                <input type="checkbox" checked={!excluded[userId]} onChange={(event) => {
                  const included = event.target.checked;
                  setExcluded((previous) => ({ ...previous, [userId]: !included }));
                }} />{' '}{name}
              </label>
              {mode !== 'EQUAL' && !excluded[userId] && (
                <Input
                  label={name + (mode === 'AMOUNT' ? ' share (₹)' : ' share (%)')}
                  type="number" min="0" max={mode === 'PERCENT' ? '100' : undefined}
                  step="0.01" required value={shares[userId] ?? ''}
                  onChange={(event) => {
                    const value = event.target.value;
                    setShares((previous) => ({ ...previous, [userId]: value }));
                  }}
                />
              )}
            </div>
          );
        })}
      </fieldset>
      <Button type="submit" disabled={busy || selected.length === 0}>
        {busy ? 'Saving…' : 'Save expense'}
      </Button>
    </form>
  );
}

export function GroupExpensesPanel({ groupId, members }: Props) {
  const { authorizedFetch, user } = useAuth();
  const client = useMemo(() => createExpensesClient(authorizedFetch, groupId), [authorizedFetch, groupId]);
  const [expenses, setExpenses] = useState<Awaited<ReturnType<ExpenseClient['list']>> | null>(null);
  const [balances, setBalances] = useState<Awaited<ReturnType<ExpenseClient['balances']>> | null>(null);
  const [loadError, setLoadError] = useState('');
  const [actionError, setActionError] = useState('');
  const [reload, setReload] = useState(0);
  const [adding, setAdding] = useState(false);
  const [payment, setPayment] = useState<Debt | null>(null);
  const [busy, setBusy] = useState(false);
  const settlementKeys = useRef(new Map<string, string>());

  useEffect(() => {
    let current = true;
    Promise.all([client.list(), client.balances()]).then(([expenses, balances]) => {
      if (!current) return;
      setExpenses(expenses);
      setBalances(balances);
    }).catch((error: Error) => {
      if (current) setLoadError(error.message);
    });
    return () => { current = false; };
  }, [client, reload]);

  function refresh() {
    setExpenses(null);
    setBalances(null);
    setLoadError('');
    setReload((value) => value + 1);
  }

  async function save(action: () => Promise<unknown>, close: () => void) {
    setBusy(true);
    setActionError('');
    try {
      await action();
      close();
      refresh();
    } catch (error) {
      setActionError(error instanceof Error ? error.message : 'Unable to save.');
    } finally {
      setBusy(false);
    }
  }

  function settle(debt: Debt) {
    const transfer = debt.toUserId + ':' + debt.amount;
    const key = settlementKeys.current.get(transfer) ?? crypto.randomUUID();
    settlementKeys.current.set(transfer, key);
    void save(() => client.settle(debt, key), () => {
      settlementKeys.current.delete(transfer);
      setPayment(null);
    });
  }

  function name(userId: string) {
    return userId === user?.id ? 'You' : members.find((member) => member.userId === userId)?.displayName || userId;
  }

  if (loadError) return <div role="alert">{loadError} <Button onClick={refresh}>Retry</Button></div>;
  if (!expenses || !balances) return <p role="status">Loading expenses and balances…</p>;

  return (
    <div className="cu-groups-stack cu-expenses">
      <section>
        <h3>Expenses</h3>
        <Button onClick={() => { setActionError(''); setAdding(true); }}>Add expense</Button>
        {expenses.items.length === 0 && <p>No expenses yet.</p>}
        <ul>
          {expenses.items.map((expense) => (
            <li key={expense.id}>
              <details>
                <summary>
                  {expense.title} · {money(expense.amount, expense.currency)} · Paid by {name(expense.paidBy)}
                  {expense.status === 'CANCELLED' && ' · Cancelled'}
                </summary>
                <ul>
                  {expense.splits.map((split) => (
                    <li key={split.userId}>{name(split.userId)} · {money(split.share, expense.currency)}</li>
                  ))}
                </ul>
              </details>
            </li>
          ))}
        </ul>
      </section>
      <section>
        <h3>Balances</h3>
        {balances.balances.length === 0 && <p>No balances yet.</p>}
        <ul>
          {balances.balances.map(({ userId, netAmount }) => (
            <li key={userId}>
              {name(userId)} · {netAmount < 0 ? 'Owes' : netAmount > 0 ? 'Is owed' : 'Settled'}{' '}
              {netAmount !== 0 && money(Math.abs(netAmount), balances.currency)}
            </li>
          ))}
        </ul>
        <h4>Settle up</h4>
        {balances.simplifiedDebts.length === 0 && <p>No outstanding payments.</p>}
        <ul>
          {balances.simplifiedDebts.map((debt) => (
            <li key={debt.fromUserId + ':' + debt.toUserId}>
              {name(debt.fromUserId)} → {name(debt.toUserId)} · {money(debt.amount, balances.currency)}{' '}
              {debt.fromUserId === user?.id && (
                <Button size="sm" onClick={() => { setActionError(''); setPayment(debt); }}>
                  Settle up
                </Button>
              )}
            </li>
          ))}
        </ul>
      </section>
      <Modal open={adding} title="Add expense" onClose={() => { if (!busy) setAdding(false); }}>
        {actionError && adding && <Alert tone="danger">{actionError}</Alert>}
        {adding && <ExpenseForm members={members} busy={busy}
          onSave={(draft) => void save(() => client.create(draft), () => setAdding(false))} />}
      </Modal>
      <Modal open={Boolean(payment)} title="Record payment" onClose={() => { if (!busy) setPayment(null); }}>
        {actionError && payment && <Alert tone="danger">{actionError}</Alert>}
        {payment && (
          <div className="cu-groups-stack cu-expenses">
            <p>Confirm you already paid {money(payment.amount, balances.currency)} to {name(payment.toUserId)}.</p>
            <Button disabled={busy} onClick={() => settle(payment)}>
              {busy ? 'Recording…' : 'Record payment'}
            </Button>
          </div>
        )}
      </Modal>
    </div>
  );
}
