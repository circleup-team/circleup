import { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Button, Icon, Modal } from '../../components/ui/index.ts';
import { useAuth } from '../../shared/auth/index.ts';
import { isFlagOn } from '../../shared/flags/index.ts';
import { UserAvatar } from '../../shared/photos/index.ts';
import { onlinePayment, type PaymentRuleState } from '../payments/onlinePayments.ts';
import { OnlineCheckoutStatus, useOnlineCheckout } from '../payments/OnlineCheckout.tsx';
import { createPaymentsClient } from '../payments/paymentsClient.ts';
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
  memberName: (userId: string) => string;
  /** Whether the user can pay online. */
  paymentRule?: PaymentRuleState;
  onChanged: () => void;
  onClose: () => void;
  /** Given to whoever may do it. */
  onEdit?: () => void;
  onDelete?: () => void;
  /** Starts paying the user's share as soon as it opens. */
  payNow?: boolean;
}

/** One split request: how much is in, who has paid, marking shares as paid and reminding the others. */
export function ExpenseDetailModal({ groupId, expense, memberName, paymentRule = null, onChanged, onClose, onEdit, onDelete, payNow = false }: ExpenseDetailModalProps) {
  const { authorizedFetch, apiBaseUrl, user } = useAuth();
  const client = useMemo(() => createExpensesClient(authorizedFetch, groupId), [authorizedFetch, groupId]);
  const payments = useMemo(() => createPaymentsClient(authorizedFetch, apiBaseUrl), [authorizedFetch, apiBaseUrl]);
  const checkout = useOnlineCheckout(payments, groupId, onChanged);
  const [open, setOpen] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState<'pay' | 'remind' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reminded, setReminded] = useState<number | null>(null);
  const keys = useRef(new Map<string, string>());

  const me = user?.id;
  const cancelled = expense.status === 'CANCELLED';
  const isPayer = expense.paidBy === me;
  const shares = expenseShares(expense);
  const progress = progressOf(shares);
  const money = (units: number) => formatMoney(unitsToAmount(units), expense.currency);
  const date = formatExpenseDate(expense.createdAt);

  const payOwnShare = (units: number) =>
    checkout.begin({ payeeId: expense.paidBy, amount: unitsToAmount(units), expenseId: expense.id });
  const payOnOpen = useRef(payNow);
  useEffect(() => {
    // Once only, or a second order would be made.
    if (!payOnOpen.current) return;
    payOnOpen.current = false;
    const own = shares.find(({ split }) => split.userId === me);
    if (own && own.remainingUnits > 0) void payOwnShare(own.remainingUnits);
  });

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
    return splitPaymentDetail(expense, share.split, (userId) => (userId === me ? 'you' : memberName(userId)));
  }

  return (
    <Modal
      open
      title={expense.title}
      subtitle={`Paid by ${isPayer ? 'you' : memberName(expense.paidBy)}${date ? ` · ${date}` : ''}`}
      closeOnBackdrop={!checkout.flow}
      closeOnEscape={!checkout.flow}
      onClose={() => {
        if (!checkout.busy) onClose();
      }}
      footer={
        (onEdit || onDelete) && !checkout.flow ? (
          <>
            {onDelete && <Button variant="ghost" className="cu-split-cancel" onClick={onDelete}>Delete</Button>}
            {onEdit && <Button onClick={onEdit}>Edit</Button>}
          </>
        ) : undefined
      }
    >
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
        <OnlineCheckoutStatus
          checkout={checkout}
          onDone={() => {
            checkout.close();
            setOpen(null);
          }}
        />
        <ul inert={Boolean(checkout.flow)}>
          {shares.map((share) => {
            const { split, done } = share;
            const { userId } = split;
            const unpaid = !cancelled && !done;
            // Only whoever got the money can say that it was paid; the others can pay online.
            const mayMark = unpaid && isPayer;
            const own = unpaid && userId === me;
            const online =
              own && isFlagOn('FEATURE_SHARE_PAYMENTS')
                ? onlinePayment(paymentRule, unitsToAmount(share.remainingUnits), expense.currency)
                : null;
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
                {mayMark ? (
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
                {mayMark && open === userId && (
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
                    <Button
                      type="submit"
                      size="sm"
                      loading={busy === 'pay'}
                      disabled={busy !== null}
                    >
                      {share.partial ? `Mark ${money(share.remainingUnits)} as paid` : 'Mark as paid'}
                    </Button>
                  </form>
                )}
                {own && !checkout.flow && (
                  <div className="cu-split-pay">
                    {online?.allowed && (
                      <Button
                        size="sm"
                        className="cu-pay-btn"
                        onClick={() => void payOwnShare(share.remainingUnits)}
                      >
                        Pay {money(share.remainingUnits)}
                      </Button>
                    )}
                    <small>
                      {online?.reason && `${online.reason.replace(/\.$/, '')}. `}
                      Paid in cash? Only {memberName(expense.paidBy)} can mark it as paid.
                    </small>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </div>
    </Modal>
  );
}
