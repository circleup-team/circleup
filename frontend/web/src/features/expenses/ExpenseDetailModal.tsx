import { useMemo, useRef, useState } from 'react';
import { Alert, Button, Icon, Modal } from '../../components/ui/index.ts';
import { useAuth } from '../../shared/auth/index.ts';
import { isFlagOn } from '../../shared/flags/index.ts';
import { UserAvatar } from '../../shared/photos/index.ts';
import {
  expenseShares,
  formatExpenseDate,
  formatMoney,
  progressOf,
  splitPaymentDetail,
  unitsToAmount,
  type Expense,
  type ExpenseShare,
} from './expenseLogic.ts';
import { createExpensesClient } from './expensesClient.ts';

export interface ExpenseDetailModalProps {
  groupId: string;
  expense: Expense;
  /** All expenses of the group: someone who owes nothing on any of them has paid this one too. */
  expenses: readonly Expense[];
  memberName: (userId: string) => string;
  /** Owners and admins of the group may mark anyone's share as paid. */
  isAdmin: boolean;
  onChanged: () => void;
  onClose: () => void;
}

/** One split request: how much is in, who has paid, marking shares as paid and reminding the others. */
export function ExpenseDetailModal({ groupId, expense, expenses, memberName, isAdmin, onChanged, onClose }: ExpenseDetailModalProps) {
  const { authorizedFetch, user } = useAuth();
  const client = useMemo(() => createExpensesClient(authorizedFetch, groupId), [authorizedFetch, groupId]);
  const [open, setOpen] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState<'pay' | 'remind' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reminded, setReminded] = useState<number | null>(null);
  const keys = useRef(new Map<string, string>());

  const me = user?.id;
  const cancelled = expense.status === 'CANCELLED';
  const isPayer = expense.paidBy === me;
  const shares = expenseShares(expense, expenses);
  const progress = progressOf(shares);
  const money = (units: number) => formatMoney(unitsToAmount(units), expense.currency);
  const date = formatExpenseDate(expense.createdAt);

  async function run(kind: 'pay' | 'remind', action: () => Promise<void>) {
    setBusy(kind);
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'That did not work. Try again.');
    } finally {
      setBusy(null);
    }
  }

  const markPaid = ({ split, remainingUnits }: ExpenseShare) =>
    run('pay', async () => {
      // The same payment sent again must not count twice.
      const id = `${split.userId}:${remainingUnits}`;
      const key = keys.current.get(id) ?? crypto.randomUUID();
      keys.current.set(id, key);
      await client.settle(
        {
          fromUserId: split.userId,
          toUserId: expense.paidBy,
          expenseId: expense.id,
          amount: unitsToAmount(remainingUnits),
          note: note.trim() || null,
        },
        key,
      );
      setOpen(null);
      onChanged();
    });

  const remind = () =>
    run('remind', async () => {
      setReminded((await client.remind(expense.id)).remindedUserIds.length);
    });

  function statusOf(share: ExpenseShare): string {
    if (share.split.userId === expense.paidBy) return 'Paid the bill';
    if (cancelled) return 'Cancelled';
    if (share.done && !share.split.payments?.length) return 'Settled up';
    return splitPaymentDetail(expense, share.split, (userId) => (userId === me ? 'you' : memberName(userId)));
  }

  return (
    <Modal open title={expense.title} subtitle={`Paid by ${isPayer ? 'you' : memberName(expense.paidBy)}${date ? ` · ${date}` : ''}`} onClose={onClose}>
      <div className="cu-split-detail">
        <p className="cu-split-total">
          Total: {formatMoney(expense.amount, expense.currency)}
          {cancelled && ' · Cancelled'}
        </p>
        {expense.description && <p className="cu-split-notes">{expense.description}</p>}
        {!cancelled && (
          <>
            <div
              className="cu-exp-progress-track"
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={progress.percent}
              aria-label="Paid so far"
            >
              <div className="cu-exp-progress-fill" style={{ width: `${progress.percent}%` }} />
            </div>
            <div className="cu-split-ends">
              <span>{money(progress.paidUnits)} paid</span>
              <span>{money(progress.remainingUnits)} left</span>
            </div>
            <div className="cu-split-ends cu-split-count">
              <strong>
                {progress.paidCount} of {shares.length} paid
              </strong>
              {isPayer && progress.remainingUnits > 0 && isFlagOn('FEATURE_SPLIT_REQUESTS') && (
                <Button size="sm" variant="ghost" loading={busy === 'remind'} disabled={busy !== null} onClick={() => void remind()}>
                  Send reminder
                </Button>
              )}
            </div>
          </>
        )}
        {error && (
          <Alert tone="danger" onDismiss={() => setError(null)}>
            {error}
          </Alert>
        )}
        {reminded !== null && (
          <Alert tone="success" onDismiss={() => setReminded(null)}>
            Reminder sent to {reminded} {reminded === 1 ? 'person' : 'people'}.
          </Alert>
        )}
        <ul>
          {shares.map((share) => {
            const { split, done } = share;
            const { userId } = split;
            const mayPay = !cancelled && !done && (isPayer || isAdmin || userId === me);
            const row = (
              <>
                <span className="cu-split-face">
                  <UserAvatar id={userId} name={memberName(userId)} size={42} />
                  {done && !cancelled && <Icon name="check" size={12} />}
                </span>
                <span className="cu-split-name">
                  {memberName(userId)}
                  <small className={done && !cancelled ? 'cu-split-done' : undefined}>{statusOf(share)}</small>
                </span>
                <strong className="cu-split-part">{formatMoney(split.share, expense.currency)}</strong>
              </>
            );
            return (
              <li key={userId}>
                {mayPay ? (
                  <button
                    type="button"
                    className="cu-split-row"
                    aria-expanded={open === userId}
                    title="Mark as paid"
                    onClick={() => {
                      setOpen(open === userId ? null : userId);
                      setNote('');
                    }}
                  >
                    {row}
                  </button>
                ) : (
                  <div className="cu-split-row">{row}</div>
                )}
                {mayPay && open === userId && (
                  <form
                    className="cu-split-pay"
                    onSubmit={(event) => {
                      event.preventDefault();
                      void markPaid(share);
                    }}
                  >
                    <input
                      autoFocus
                      aria-label="Note"
                      placeholder="Add a note…"
                      maxLength={300}
                      value={note}
                      onChange={(event) => setNote(event.target.value)}
                    />
                    <Button type="button" size="sm" variant="ghost" disabled={busy !== null} onClick={() => setOpen(null)}>
                      Cancel
                    </Button>
                    <Button type="submit" size="sm" loading={busy === 'pay'} disabled={busy !== null}>
                      {share.partial ? `Mark ${money(share.remainingUnits)} as paid` : 'Mark as paid'}
                    </Button>
                  </form>
                )}
              </li>
            );
          })}
        </ul>
      </div>
    </Modal>
  );
}
