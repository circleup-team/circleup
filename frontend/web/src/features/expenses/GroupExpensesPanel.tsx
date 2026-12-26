import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import './expenses.css';
import { Alert, Button, Input, Modal } from '../../components/ui/index.ts';
import { useAuth } from '../../shared/auth/index.ts';
import type { GroupMemberDto } from '../groups/types.ts';
import { createExpensesClient, type Debt, type ExpenseDraft, type SplitMode } from './expensesClient.ts';
import {
  createPaymentsClient,
  type PaymentReceipt,
  type PaymentRuleValues,
  type PaymentVerification,
} from '../payments/paymentsClient.ts';
import { OVER_PAYMENT_LIMIT, onlinePayment, PAYMENTS_DISABLED, PAYMENTS_UNAVAILABLE } from '../payments/onlinePayments.ts';
import { loadRazorpayCheckout, openRazorpayCheckout } from '../payments/razorpayCheckout.ts';

interface Props {
  groupId: string;
  members: readonly ExpenseMember[];
  /** Scrolls to what the user owes this member (an expense card in the chat). */
  settleWith?: string | null;
}

/** Someone an expense can be split with. */
export type ExpenseMember = Pick<GroupMemberDto, 'userId' | 'displayName'>;

type ExpenseClient = ReturnType<typeof createExpensesClient>;

type PaymentFlow = {
  debt: Debt;
  idempotencyKey: string;
  phase: 'starting' | 'checkout' | 'verifying' | 'order-failed' | 'verification-failed' | 'failure' | 'success';
  message?: string;
  verification?: PaymentVerification;
  receipt?: PaymentReceipt;
};

function money(amount: number, currency = 'INR') {
  return new Intl.NumberFormat('en-IN', { style: 'currency', currency }).format(amount);
}

function ExpenseForm({ members, onSave, busy }: {
  members: readonly ExpenseMember[];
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

/** The Add expense form; a failed save can be tried again without saving the expense twice. */
export function AddExpenseModal({ client, members, onClose, onSaved }: {
  client: ExpenseClient;
  members: readonly ExpenseMember[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const keys = useRef(new Map<string, string>());

  async function save(draft: ExpenseDraft) {
    const form = JSON.stringify(draft);
    const key = keys.current.get(form) ?? crypto.randomUUID();
    keys.current.set(form, key);
    setBusy(true);
    setError('');
    try {
      await client.create(draft, key);
      onSaved();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save.');
      setBusy(false);
    }
  }

  return (
    <Modal open title="Add expense" onClose={() => { if (!busy) onClose(); }}>
      {error && <Alert tone="danger">{error}</Alert>}
      <ExpenseForm members={members} busy={busy} onSave={(draft) => void save(draft)} />
    </Modal>
  );
}

/** Expenses, balances and settling up. */
export function GroupExpensesPanel(props: Props) {
  return <Expenses {...props} />;
}

/** Only what has to be paid, in a window over the chat (the chat's paperclip menu and expense cards). */
export function SettleUpModal(props: Props & { onClose: () => void; onAddExpense: () => void }) {
  return <Expenses {...props} />;
}

function Expenses({
  groupId,
  members,
  settleWith = null,
  onClose,
  onAddExpense,
}: Props & { onClose?: () => void; onAddExpense?: () => void }) {
  const { authorizedFetch, apiBaseUrl, user } = useAuth();
  const client = useMemo(() => createExpensesClient(authorizedFetch, groupId), [authorizedFetch, groupId]);
  const payments = useMemo(
    () => createPaymentsClient(authorizedFetch, apiBaseUrl),
    [authorizedFetch, apiBaseUrl],
  );
  const [expenses, setExpenses] = useState<Awaited<ReturnType<ExpenseClient['list']>> | null>(null);
  const [balances, setBalances] = useState<Awaited<ReturnType<ExpenseClient['balances']>> | null>(null);
  const [loadError, setLoadError] = useState('');
  const [actionError, setActionError] = useState('');
  const [paymentRule, setPaymentRule] = useState<PaymentRuleValues | null>(null);
  const [paymentRuleError, setPaymentRuleError] = useState('');
  const [paymentFlow, setPaymentFlow] = useState<PaymentFlow | null>(null);
  const [requestingDebt, setRequestingDebt] = useState<string | null>(null);
  const [requestMessage, setRequestMessage] = useState('');
  const [reload, setReload] = useState(0);
  const [adding, setAdding] = useState(false);
  const [payment, setPayment] = useState<Debt | null>(null);
  const [busy, setBusy] = useState(false);
  const settlementKeys = useRef(new Map<string, string>());
  const settleRowRef = useRef<HTMLLIElement | null>(null);

  useEffect(() => {
    if (settleWith && expenses && balances) settleRowRef.current?.scrollIntoView({ block: 'center' });
  }, [settleWith, expenses, balances]);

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

  useEffect(() => {
    let current = true;
    payments.getEffectiveRule().then((rule) => {
      if (!current) return;
      setPaymentRule(rule);
      setPaymentRuleError('');
    }).catch((error: Error) => {
      if (current) setPaymentRuleError(error.message);
    });
    return () => { current = false; };
  }, [payments, reload]);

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
      onClose?.();
    });
  }

  async function beginCheckout(debt: Debt, idempotencyKey = crypto.randomUUID()) {
    setPaymentFlow({ debt, idempotencyKey, phase: 'starting' });
    try {
      const order = await payments.createOrder({ groupId, payeeId: debt.toUserId }, idempotencyKey);
      if (order.status !== 'CREATED') {
        throw new Error('This order is not open for checkout. Retry verification if you already completed payment.');
      }
      const Razorpay = await loadRazorpayCheckout();
      setPaymentFlow({ debt, idempotencyKey, phase: 'checkout' });
      openRazorpayCheckout(
        Razorpay,
        order,
        (response) => {
          const verification: PaymentVerification = { paymentId: order.paymentId, ...response };
          void verifyPayment(debt, idempotencyKey, verification);
        },
        (message) => setPaymentFlow((current) => current
          ? { ...current, phase: 'failure', message }
          : current),
        () => setPaymentFlow((current) => current?.phase === 'checkout'
          ? { ...current, phase: 'failure', message: 'Checkout was closed before payment completed.' }
          : current),
      );
    } catch (error) {
      setPaymentFlow({
        debt,
        idempotencyKey,
        phase: 'order-failed',
        message: error instanceof Error ? error.message : 'Unable to start checkout.',
      });
    }
  }

  async function verifyPayment(debt: Debt, idempotencyKey: string, verification: PaymentVerification) {
    setPaymentFlow({ debt, idempotencyKey, phase: 'verifying', verification });
    try {
      const receipt = await payments.verifyPayment(verification);
      setPaymentFlow({
        debt,
        idempotencyKey,
        phase: 'success',
        verification,
        receipt,
      });
      refresh();
    } catch (error) {
      setPaymentFlow({
        debt,
        idempotencyKey,
        phase: 'verification-failed',
        verification,
        message: error instanceof Error ? error.message : 'Payment verification is pending.',
      });
    }
  }

  async function requestPayment(debt: Debt) {
    const debtKey = debt.fromUserId + ':' + debt.toUserId;
    setRequestingDebt(debtKey);
    setActionError('');
    setRequestMessage('');
    try {
      await payments.requestPayment(groupId, debt.fromUserId);
      setRequestMessage(`Payment request sent to ${name(debt.fromUserId)}.`);
    } catch (error) {
      setActionError(error instanceof Error ? error.message : 'Unable to request payment.');
    } finally {
      setRequestingDebt(null);
    }
  }

  function name(userId: string) {
    return userId === user?.id ? 'You' : members.find((member) => member.userId === userId)?.displayName || userId;
  }

  if (loadError || !expenses || !balances) {
    const state = loadError
      ? <div role="alert">{loadError} <Button onClick={refresh}>Retry</Button></div>
      : <p role="status">Loading expenses and balances…</p>;
    return onClose ? <Modal open title="Payment" onClose={onClose}>{state}</Modal> : state;
  }

  const notices = (
    <>
        {paymentRuleError && <Alert tone="warning" title={PAYMENTS_UNAVAILABLE}>{paymentRuleError}</Alert>}
        {paymentRule && !paymentRule.paymentsEnabled && (
          <Alert tone="info">{PAYMENTS_DISABLED}</Alert>
        )}
        {requestMessage && <Alert tone="success" onDismiss={() => setRequestMessage('')}>{requestMessage}</Alert>}
    </>
  );
  const debts = (
    <ul>
      {balances.simplifiedDebts.map((debt) => (
        <li
          key={debt.fromUserId + ':' + debt.toUserId}
          ref={debt.fromUserId === user?.id && debt.toUserId === settleWith ? settleRowRef : undefined}
        >
          {name(debt.fromUserId)} → {name(debt.toUserId)} · {money(debt.amount, balances.currency)}{' '}
          {debt.fromUserId === user?.id && (
            <>
              <Button size="sm" onClick={() => { setActionError(''); setPayment(debt); }}>
                Record payment
              </Button>{' '}
              {paymentRule?.paymentsEnabled && balances.currency === 'INR' && (
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={!onlinePayment(paymentRule, debt.amount, balances.currency).allowed}
                  onClick={() => void beginCheckout(debt)}
                >
                  {onlinePayment(paymentRule, debt.amount, balances.currency).allowed
                    ? 'Pay with Razorpay'
                    : OVER_PAYMENT_LIMIT}
                </Button>
              )}
            </>
          )}
          {debt.toUserId === user?.id && paymentRule?.paymentsEnabled && (
            <>
              {' '}
              <Button
                size="sm"
                variant="secondary"
                disabled={requestingDebt === debt.fromUserId + ':' + debt.toUserId}
                loading={requestingDebt === debt.fromUserId + ':' + debt.toUserId}
                onClick={() => void requestPayment(debt)}
              >
                Request payment
              </Button>
            </>
          )}
        </li>
      ))}
    </ul>
  );
  const problem = actionError && !payment && <Alert tone="danger">{actionError}</Alert>;
  const paying = (
    <>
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
      <Modal
        open={Boolean(paymentFlow)}
        title="Pay with Razorpay"
        subtitle={paymentFlow ? `${money(paymentFlow.debt.amount, balances.currency)} to ${name(paymentFlow.debt.toUserId)}` : undefined}
        onClose={() => {
          if (paymentFlow && !['starting', 'checkout', 'verifying'].includes(paymentFlow.phase)) {
            setPaymentFlow(null);
          }
        }}
        closeOnBackdrop={false}
        closeOnEscape={false}
      >
        {paymentFlow?.phase === 'starting' && <p role="status">Preparing secure checkout…</p>}
        {paymentFlow?.phase === 'checkout' && <p role="status">Complete your payment in the Razorpay checkout window.</p>}
        {paymentFlow?.phase === 'verifying' && <p role="status">Payment received by checkout. Verifying and recording it…</p>}
        {paymentFlow?.phase === 'order-failed' && (
          <div className="cu-groups-stack">
            <Alert tone="danger" title="Could not start checkout">{paymentFlow.message}</Alert>
            <p>Retrying uses the same request key to avoid creating a duplicate order.</p>
            <Button onClick={() => void beginCheckout(paymentFlow.debt, paymentFlow.idempotencyKey as ReturnType<typeof crypto.randomUUID>)}>
              Retry checkout
            </Button>
          </div>
        )}
        {paymentFlow?.phase === 'verification-failed' && (
          <div className="cu-groups-stack">
            <Alert tone="warning" title="Payment verification pending">{paymentFlow.message}</Alert>
            <p>Do not pay again. Retry verification for this checkout.</p>
            {paymentFlow.verification && (
              <Button onClick={() => void verifyPayment(
                paymentFlow.debt,
                paymentFlow.idempotencyKey,
                paymentFlow.verification!,
              )}>
                Retry verification
              </Button>
            )}
          </div>
        )}
        {paymentFlow?.phase === 'failure' && (
          <div className="cu-groups-stack">
            <Alert tone="danger" title="Payment not completed">{paymentFlow.message}</Alert>
            <p>You can close this message and try checkout again.</p>
          </div>
        )}
        {paymentFlow?.phase === 'success' && (
          <Alert tone="success" title="Payment successful">
            Receipt {paymentFlow.receipt?.receiptNumber} · {paymentFlow.receipt?.status}
          </Alert>
        )}
        {paymentFlow && ['failure', 'success'].includes(paymentFlow.phase) && (
          <div className="cu-groups-actions">
            {paymentFlow.phase === 'failure' && (
              <Button variant="secondary" onClick={() => void beginCheckout(paymentFlow.debt)}>
                Try again
              </Button>
            )}
            <Button onClick={() => {
              const paid = paymentFlow.phase === 'success';
              setPaymentFlow(null);
              if (paid) onClose?.();
            }}>
              Done
            </Button>
          </div>
        )}
      </Modal>
    </>
  );

  if (onClose) {
    return (
      <>
        <Modal open={!payment && !paymentFlow} title="Payment" subtitle="Settle what is owed in this chat." onClose={onClose}>
          <div className="cu-groups-stack cu-expenses">
            {notices}
            {balances.simplifiedDebts.length === 0 ? (
              <>
                <p>Nobody owes anything here. Add an expense first, then pay your share.</p>
                <Button onClick={onAddExpense}>Add expense</Button>
              </>
            ) : (
              debts
            )}
            {problem}
          </div>
        </Modal>
        {paying}
      </>
    );
  }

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
        {notices}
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
        {debts}
      </section>
      {problem}
      {adding && (
        <AddExpenseModal client={client} members={members} onClose={() => setAdding(false)} onSaved={refresh} />
      )}
      {paying}
    </div>
  );
}
