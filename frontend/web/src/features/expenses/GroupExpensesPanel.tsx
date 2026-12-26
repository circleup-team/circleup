import { useEffect, useMemo, useRef, useState } from 'react';
import './expenses.css';
import { Alert, Button, Icon, Modal, PopupMenu } from '../../components/ui/index.ts';
import { useAuth } from '../../shared/auth/index.ts';
import { isFlagOn } from '../../shared/flags/index.ts';
import { UserAvatar } from '../../shared/photos/index.ts';
import type { GroupMemberDto } from '../groups/types.ts';
import { onlinePayment, PAYMENTS_DISABLED, type PaymentRuleState } from '../payments/onlinePayments.ts';
import { createPaymentsClient } from '../payments/paymentsClient.ts';
import { OnlineCheckoutStatus, useOnlineCheckout } from '../payments/OnlineCheckout.tsx';
import { ExpenseDetailModal } from './ExpenseDetailModal.tsx';
import {
  canManageExpense,
  expenseShares,
  formatExpenseDate,
  formatMoney,
  isFinished,
  listedExpenses,
  ownOpenShares,
  progressOf,
  unitsToAmount,
} from './expenseLogic.ts';
import { SplitForm } from './SplitForm.tsx';
import { createExpensesClient, type Balances, type Debt, type Expense, type ExpenseDraft } from './expensesClient.ts';

/** Someone an expense can be split with (group member or direct-chat participant). */
export type ExpenseMember = Pick<GroupMemberDto, 'userId' | 'displayName'> & {
  role?: GroupMemberDto['role'];
};

type ExpenseClient = ReturnType<typeof createExpensesClient>;

interface Props {
  groupId: string;
  members: readonly ExpenseMember[];
  /** Scrolls to what the user owes this member (an expense card in the chat). */
  settleWith?: string | null;
}

/** What happens when these are deleted, for everyone in the chat. */
function deleteNote(expenses: readonly Expense[]): string {
  if (expenses.length > 1) return 'Your cancelled and fully paid expenses leave the list for everyone. No balance changes.';
  const [expense] = expenses;
  const what = `${expense.title} (${formatMoney(expense.amount, expense.currency)})`;
  if (isFinished(expense)) return `${what} leaves the list for everyone. No balance changes.`;
  const paid = expenseShares(expense)
    .filter(({ split }) => split.userId !== expense.paidBy)
    .reduce((sum, { paidUnits }) => sum + paidUnits, 0);
  return (
    `${what} leaves the list for everyone, and nobody owes anything for it any more.` +
    (paid > 0 ? ` The ${formatMoney(unitsToAmount(paid), expense.currency)} already paid will count as money to give back.` : '')
  );
}

/** The Add expense form; a failed save can be tried again without saving the expense twice. */
export function AddExpenseModal({
  client,
  members,
  currency = 'INR',
  onClose,
  onSaved,
}: {
  client: ExpenseClient;
  members: readonly ExpenseMember[];
  currency?: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { user } = useAuth();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const keys = useRef(new Map<string, string>());

  function memberName(userId: string) {
    if (userId === user?.id || (user?.id && userId.toLowerCase() === user.id.toLowerCase())) return 'You';
    return members.find((member) => member.userId.toLowerCase() === userId.toLowerCase())?.displayName || 'Unknown member';
  }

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
    <SplitForm
      members={members}
      currentUserId={user?.id ?? ''}
      currency={currency}
      busy={busy}
      error={error}
      memberName={memberName}
      onCancel={onClose}
      onSave={(draft) => void save(draft)}
    />
  );
}

/** The expenses of a group or direct chat, and who still has to pay whom. */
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
  const me = user?.id ?? '';
  const payBalances = isFlagOn('FEATURE_ONLINE_PAYMENTS');
  const payShares = isFlagOn('FEATURE_SHARE_PAYMENTS');
  const client = useMemo(() => createExpensesClient(authorizedFetch, groupId), [authorizedFetch, groupId]);
  const payments = useMemo(() => createPaymentsClient(authorizedFetch, apiBaseUrl), [authorizedFetch, apiBaseUrl]);
  const [expenses, setExpenses] = useState<Expense[] | null>(null);
  const [balances, setBalances] = useState<Balances | null>(null);
  const [paymentRule, setPaymentRule] = useState<PaymentRuleState>(null);
  const [loadError, setLoadError] = useState('');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [reload, setReload] = useState(0);
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [editing, setEditing] = useState<Expense | null>(null);
  const [deleting, setDeleting] = useState<Expense[] | null>(null);
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [receiving, setReceiving] = useState<Debt | null>(null);
  const settlementKeys = useRef(new Map<string, string>());
  const settleRowRef = useRef<HTMLLIElement | null>(null);
  const refresh = () => setReload((value) => value + 1);
  const checkout = useOnlineCheckout(payments, groupId, refresh);

  useEffect(() => {
    if (settleWith && balances) settleRowRef.current?.scrollIntoView({ block: 'center' });
  }, [settleWith, balances]);

  useEffect(() => {
    let current = true;
    Promise.all([client.list(), client.balances()])
      .then(([{ items }, loadedBalances]) => {
        if (!current) return;
        setExpenses(items);
        setBalances(loadedBalances);
        setLoadError('');
      })
      .catch((err: Error) => {
        if (current) setLoadError(err.message);
      });
    return () => {
      current = false;
    };
  }, [client, reload]);

  useEffect(() => {
    if (!payBalances && !payShares) return;
    let current = true;
    payments
      .getEffectiveRule()
      .then((rule) => {
        if (current) setPaymentRule(rule);
      })
      .catch(() => {
        if (current) setPaymentRule('unavailable');
      });
    return () => {
      current = false;
    };
  }, [payments, reload, payBalances, payShares]);

  async function run(action: () => Promise<unknown>, done: () => void) {
    setBusy(true);
    setError('');
    try {
      await action();
      done();
      refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'That did not work. Try again.');
    } finally {
      setBusy(false);
    }
  }

  function name(userId: string) {
    if (userId === me) return 'You';
    return members.find((member) => member.userId === userId)?.displayName || 'Former member';
  }

  function markReceived(debt: Debt) {
    // The same payment sent again must not count twice.
    const id = `${debt.fromUserId}:${debt.amount}`;
    const key = settlementKeys.current.get(id) ?? crypto.randomUUID();
    settlementKeys.current.set(id, key);
    void run(
      () => client.settle({ fromUserId: debt.fromUserId, toUserId: debt.toUserId, amount: debt.amount }, key),
      () => {
        settlementKeys.current.delete(id);
        setReceiving(null);
      },
    );
  }

  if (loadError || !expenses || !balances) {
    const body = loadError ? (
      <div className="cu-expenses">
        <Alert tone="danger" title="Could not load expenses">{loadError}</Alert>
        <div>
          <Button onClick={refresh}>Retry</Button>
        </div>
      </div>
    ) : (
      <p className="cu-exp-note" role="status">Loading expenses…</p>
    );
    return onClose ? <Modal open title="Payment" onClose={onClose}>{body}</Modal> : body;
  }

  const currency = balances.currency || 'INR';
  const debts = balances.simplifiedDebts;
  const net = balances.balances.find(({ userId }) => userId === me)?.netAmount ?? 0;
  const listed = listedExpenses(expenses);
  const finished = listed.filter((expense) => expense.paidBy === me && isFinished(expense));
  const openExpense = expenses.find(({ id }) => id === openId);
  const may = (amount: number, of = currency) => onlinePayment(paymentRule, amount, of);

  function edit(expense: Expense) {
    setError('');
    setEditing(expense);
  }

  function askToDelete(items: Expense[]) {
    setError('');
    setDeleting(items);
  }

  function payButtons(debt: Debt) {
    if (payBalances) {
      const { allowed, reason } = may(debt.amount);
      if (!allowed) return reason === PAYMENTS_DISABLED ? null : reason && <small>{reason}</small>;
      return (
        <Button size="sm" className="cu-pay-btn" onClick={() => void checkout.begin({ payeeId: debt.toUserId, amount: debt.amount })}>
          Pay {formatMoney(debt.amount, currency)}
        </Button>
      );
    }
    if (!payShares) return null;
    const shares = ownOpenShares(expenses ?? [], me, debt.toUserId).filter(
      ({ expense, units }) => may(unitsToAmount(units), expense.currency).allowed,
    );
    // On the page the expenses are right below, and each can be paid from its details.
    if (!onClose && shares.length > 1) return null;
    return shares.map(({ expense, units }) => {
      const button = (
        <Button
          key={expense.id}
          size="sm"
          className="cu-pay-btn"
          onClick={() =>
            void checkout.begin({ payeeId: expense.paidBy, amount: unitsToAmount(units), expenseId: expense.id })
          }
        >
          Pay {formatMoney(unitsToAmount(units), expense.currency)}
        </Button>
      );
      return shares.length === 1 ? button : (
        <span key={expense.id} className="cu-exp-pay">
          <span>{expense.title}</span>
          {button}
        </span>
      );
    });
  }

  const debtsList = (
    <ul className="cu-exp-rows">
      {debts.map((debt) => {
        const owing = debt.fromUserId === me;
        const owed = debt.toUserId === me;
        const other = owing ? debt.toUserId : debt.fromUserId;
        return (
          <li
            key={`${debt.fromUserId}:${debt.toUserId}`}
            className="cu-exp-row cu-exp-debt"
            ref={owing && debt.toUserId === settleWith ? settleRowRef : undefined}
          >
            <UserAvatar id={other} name={name(other)} size={42} />
            <span className="cu-exp-text">
              {name(other)}
              <small>{owing ? 'You owe' : owed ? 'Owes you' : `Owes ${name(debt.toUserId)}`}</small>
            </span>
            <strong className={owing ? 'cu-exp-owe' : owed ? 'cu-exp-get' : undefined}>
              {formatMoney(debt.amount, currency)}
            </strong>
            {(owing || owed) && (
              <span className="cu-exp-actions">
                {owing && payButtons(debt)}
                {owed && payBalances && may(debt.amount).allowed && (
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={busy}
                    onClick={() =>
                      void run(
                        () => payments.requestPayment(groupId, debt.fromUserId),
                        () => setMessage(`Payment request sent to ${name(debt.fromUserId)}.`),
                      )
                    }
                  >
                    Request payment
                  </Button>
                )}
                {owed && (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      setError('');
                      setReceiving(debt);
                    }}
                  >
                    Mark as received
                  </Button>
                )}
              </span>
            )}
            {owing && onClose && (
              <small className="cu-exp-cash">Paid in cash? Only {name(debt.toUserId)} can mark it as received.</small>
            )}
          </li>
        );
      })}
    </ul>
  );

  const notices = (
    <>
      {error && !receiving && !editing && !deleting && (
        <Alert tone="danger" onDismiss={() => setError('')}>{error}</Alert>
      )}
      {message && <Alert tone="success" onDismiss={() => setMessage('')}>{message}</Alert>}
    </>
  );

  const windows = (
    <>
      {receiving && (
        <Modal
          open
          title={`Received ${formatMoney(receiving.amount, currency)}?`}
          onClose={() => {
            if (!busy) setReceiving(null);
          }}
          footer={
            <>
              <Button variant="secondary" disabled={busy} onClick={() => setReceiving(null)}>Cancel</Button>
              <Button loading={busy} disabled={busy} onClick={() => markReceived(receiving)}>Mark as received</Button>
            </>
          }
        >
          {error && <Alert tone="danger">{error}</Alert>}
          <p className="cu-exp-ask">Confirm that {name(receiving.fromUserId)} has paid you, for example in cash.</p>
        </Modal>
      )}
      <Modal
        open={Boolean(checkout.flow)}
        title="Pay online"
        subtitle={
          checkout.flow
            ? `${formatMoney(checkout.flow.target.amount, currency)} to ${name(checkout.flow.target.payeeId)}`
            : undefined
        }
        onClose={() => {
          if (!checkout.busy) checkout.close();
        }}
        closeOnBackdrop={false}
        closeOnEscape={false}
      >
        <OnlineCheckoutStatus
          checkout={checkout}
          onDone={(paid) => {
            checkout.close();
            if (paid) onClose?.();
          }}
        />
      </Modal>
    </>
  );

  // Over the chat: only what has to be paid.
  if (onClose) {
    return (
      <>
        <Modal open={!receiving && !checkout.flow} title="Payment" onClose={onClose}>
          <div className="cu-expenses">
            {notices}
            {debts.length > 0 ? (
              debtsList
            ) : (
              <>
                <p className="cu-exp-note">Nobody owes anything here.</p>
                {onAddExpense && <Button onClick={onAddExpense}>Split expense</Button>}
              </>
            )}
          </div>
        </Modal>
        {windows}
      </>
    );
  }

  return (
    <div className="cu-expenses cu-exp-page">
      <div className="cu-exp-head">
        <p>
          {net > 0 ? 'You are owed' : net < 0 ? 'You owe' : 'You are all settled up'}
          {net !== 0 && (
            <strong className={net > 0 ? 'cu-exp-get' : 'cu-exp-owe'}>{formatMoney(Math.abs(net), currency)}</strong>
          )}
        </p>
        <Button onClick={() => setAdding(true)}>Split expense</Button>
      </div>
      {notices}
      {debts.length > 0 && debtsList}

      <div className="cu-exp-title">
        <h2>Expenses</h2>
        {finished.length > 0 && (
          <button type="button" className="cu-exp-link-btn" onClick={() => askToDelete(finished)}>
            Clear finished
          </button>
        )}
      </div>
      {listed.length === 0 ? (
        <p className="cu-exp-note">No expenses yet.</p>
      ) : (
        <ul className="cu-exp-rows">
          {listed.map((expense) => {
            const cancelled = expense.status === 'CANCELLED';
            const shares = expenseShares(expense);
            const { paidCount, remainingUnits } = progressOf(shares);
            const paid = remainingUnits === 0;
            const mine = shares.find(({ split }) => split.userId === me)?.remainingUnits ?? 0;
            const date = formatExpenseDate(expense.createdAt);
            const manage = canManageExpense(expense, me, user?.role);
            const menuOpen = menuFor === expense.id;
            return (
              <li key={expense.id} className={manage ? 'cu-exp-managed' : undefined}>
                <button
                  type="button"
                  className={cancelled ? 'cu-exp-row cu-exp-cancelled' : 'cu-exp-row'}
                  onClick={() => setOpenId(expense.id)}
                >
                  <span className="cu-exp-icon">
                    <Icon name="receipt" size={22} />
                  </span>
                  <span className="cu-exp-text">
                    {expense.title}
                    <small>
                      Paid by {expense.paidBy === me ? 'you' : name(expense.paidBy)}
                      {date && ` · ${date}`}
                    </small>
                  </span>
                  <span className="cu-exp-amount">
                    <strong>{formatMoney(expense.amount, expense.currency)}</strong>
                    <small className={cancelled ? undefined : paid ? 'cu-exp-get' : mine > 0 ? 'cu-exp-owe' : undefined}>
                      {cancelled
                        ? 'Cancelled'
                        : paid
                          ? 'All paid'
                          : mine > 0
                            ? `You owe ${formatMoney(unitsToAmount(mine), expense.currency)}`
                            : `${paidCount} of ${shares.length} paid`}
                    </small>
                  </span>
                </button>
                {manage && (
                  <button
                    type="button"
                    className="cu-icon-btn"
                    aria-label={`Edit or delete ${expense.title}`}
                    aria-haspopup="menu"
                    aria-expanded={menuOpen}
                    onClick={() => setMenuFor(menuOpen ? null : expense.id)}
                  >
                    <Icon name="more" size={20} />
                  </button>
                )}
                {menuOpen && (
                  <PopupMenu
                    label={expense.title}
                    className="cu-exp-menu"
                    items={[
                      ...(cancelled
                        ? []
                        : [{ id: 'edit', label: 'Edit', icon: 'edit' as const, onSelect: () => edit(expense) }]),
                      {
                        id: 'delete',
                        label: 'Delete',
                        icon: 'trash' as const,
                        danger: true,
                        onSelect: () => askToDelete([expense]),
                      },
                    ]}
                    onClose={() => setMenuFor(null)}
                  />
                )}
              </li>
            );
          })}
        </ul>
      )}

      {adding && (
        <AddExpenseModal
          client={client}
          members={members}
          currency={currency}
          onClose={() => setAdding(false)}
          onSaved={refresh}
        />
      )}
      {openExpense && !editing && !deleting && (
        <ExpenseDetailModal
          groupId={groupId}
          expense={openExpense}
          memberName={name}
          paymentRule={paymentRule}
          onChanged={refresh}
          onClose={() => setOpenId(null)}
          {...(canManageExpense(openExpense, me, user?.role)
            ? {
                onEdit: openExpense.status === 'CANCELLED' ? undefined : () => edit(openExpense),
                onDelete: () => askToDelete([openExpense]),
              }
            : {})}
        />
      )}
      {editing && (
        <SplitForm
          members={members}
          currentUserId={me}
          currency={editing.currency || currency}
          editing={editing}
          busy={busy}
          error={error}
          memberName={name}
          onCancel={() => setEditing(null)}
          onSave={(draft) => void run(() => client.update(editing.id, draft), () => setEditing(null))}
        />
      )}
      {deleting && (
        <Modal
          open
          title={deleting.length === 1 ? 'Delete this expense?' : `Clear ${deleting.length} finished expenses?`}
          onClose={() => {
            if (!busy) setDeleting(null);
          }}
          footer={
            <>
              <Button variant="secondary" disabled={busy} onClick={() => setDeleting(null)}>Keep</Button>
              <Button
                variant="danger"
                loading={busy}
                disabled={busy}
                onClick={() =>
                  void run(
                    async () => {
                      for (const expense of deleting) await client.remove(expense.id);
                    },
                    () => {
                      setDeleting(null);
                      setOpenId(null);
                    },
                  )
                }
              >
                {deleting.length === 1 ? 'Delete' : 'Clear'}
              </Button>
            </>
          }
        >
          {error && <Alert tone="danger">{error}</Alert>}
          <p className="cu-exp-ask">{deleteNote(deleting)}</p>
        </Modal>
      )}
      {windows}
    </div>
  );
}
