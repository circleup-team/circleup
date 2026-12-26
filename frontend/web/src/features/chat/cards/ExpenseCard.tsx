import { Button, Icon } from '../../../components/ui/index.ts';
import { isFlagOn } from '../../../shared/flags/index.ts';
import { debtToSettle, type Debt, type Expense, type SplitMode } from '../../expenses/expensesClient.ts';
import { expenseShares, progressOf, unitsToAmount } from '../../expenses/expenseLogic.ts';
import { UserAvatar } from '../../../shared/photos/index.ts';
import { onlinePayment } from '../../payments/onlinePayments.ts';
import { MessageMeta } from './MessageMeta.tsx';
import { PreviewCard } from './PreviewCard.tsx';
import type { CardHost, MessageCardProps } from './types.ts';

const SPLIT_TEXT: Record<SplitMode, string> = {
  EQUAL: 'Split equally',
  AMOUNT: 'Split by exact amounts',
  PERCENT: 'Split by percentages',
  SHARES: 'Split by shares',
};

function money(amount: number, currency = 'INR') {
  return new Intl.NumberFormat('en-IN', { style: 'currency', currency }).format(amount);
}

/** Faces shown before the rest becomes a number. */
const MAX_FACES = 7;

/** Someone who owes a share of an expense that still counts. */
function owesShare(expense: Expense, userId: string | null): boolean {
  return (
    expense.status !== 'CANCELLED' &&
    expense.paidBy !== userId &&
    expense.splits.some((split) => split.userId === userId && split.share > 0)
  );
}

/**
 * An expense with the user's own share, what they still owe on it, and a button to settle up. It always
 * shows the group's expenses as Expense Service last gave them, never a copy of its own.
 */
export function ExpenseCard(props: MessageCardProps) {
  const { message, host } = props;
  const expense = message.referenceId ? host?.expenses?.byId.get(message.referenceId) : undefined;
  if (!host || !expense || !isFlagOn('FEATURE_EXPENSE_CARDS')) {
    return <PreviewCard {...props} icon="receipt" label="Expense" />;
  }
  return <ExpenseCardView {...props} host={host} expense={expense} debts={host.expenses?.debts} all={host.expenses ? [...host.expenses.byId.values()] : undefined} />;
}

export function ExpenseCardView({
  message,
  own,
  read,
  host,
  expense,
  debts,
  all,
}: MessageCardProps & {
  host: CardHost;
  expense: Expense;
  debts?: readonly Debt[];
  /** All expenses of the group. */
  all?: readonly Expense[];
}) {
  const { currentUserId, memberName, onSettleUp, onOpenExpense, paymentRule = null } = host;
  const cancelled = expense.status === 'CANCELLED';
  const split = expense.splits.find(({ userId }) => userId === currentUserId);
  const share = split?.share;
  const outstanding = owesShare(expense, currentUserId) ? split?.outstanding : undefined;
  // Settling up pays the whole balance with a member, which can be more than this expense.
  const debt = outstanding && debts ? debtToSettle(debts, currentUserId, expense.paidBy) : null;
  const online = debt && onlinePayment(paymentRule, debt.amount, expense.currency);
  const people = expense.splits.length;
  const shares = expenseShares(expense, all ?? [expense]);
  const progress = progressOf(shares);
  const allPaid = progress.remainingUnits === 0;

  return (
    <div className="cu-chat-card cu-chat-expense">
      <span className="cu-chat-card-icon">
        <Icon name="receipt" size={22} />
      </span>
      <div className="cu-chat-card-text">
        <strong>{expense.title}</strong>
        <span className="cu-chat-expense-total">
          {money(expense.amount, expense.currency)}
          {cancelled && ' · Cancelled'}
        </span>
      </div>
      {!cancelled && (
        <div className="cu-chat-expense-progress">
          <div className="cu-chat-expense-faces" aria-hidden="true">
            {shares.slice(0, MAX_FACES).map(({ split: { userId }, done }) => (
              <span key={userId} className={done ? undefined : 'cu-chat-expense-unpaid'}>
                <UserAvatar id={userId} name={memberName(userId)} size={28} />
              </span>
            ))}
            {people > MAX_FACES && <span className="cu-chat-expense-more">+{people - MAX_FACES}</span>}
          </div>
          {!allPaid && (
            <div className="cu-chat-expense-bar">
              <span aria-hidden="true">
                <span style={{ width: `${progress.percent}%` }} />
              </span>
              {money(unitsToAmount(progress.remainingUnits), expense.currency)} left
            </div>
          )}
          <span className={allPaid ? 'cu-chat-expense-count cu-chat-expense-all' : 'cu-chat-expense-count'}>
            {allPaid && <Icon name="check" size={16} />}
            {allPaid ? 'All paid' : `${progress.paidCount} of ${people} paid`}
          </span>
        </div>
      )}
      <div className="cu-chat-expense-details">
        <span>
          Paid by {expense.paidBy === currentUserId ? 'you' : memberName(expense.paidBy)}
        </span>
        <span>
          {expense.splitType ? SPLIT_TEXT[expense.splitType] : 'Split'} · {people} {people === 1 ? 'person' : 'people'}
        </span>
        {!cancelled && (
          <span>
            {share === undefined ? (
              'You are not part of this expense'
            ) : (
              <>
                Your share <strong>{money(share, expense.currency)}</strong>
              </>
            )}
          </span>
        )}
        {outstanding !== undefined && outstanding > 0 && (
          <span>
            You owe <strong>{money(outstanding, expense.currency)}</strong>
          </span>
        )}
        {debt && debt.amount !== outstanding && (
          <span>
            {money(debt.amount)} to {memberName(debt.toUserId)} in total
          </span>
        )}
        {outstanding === 0 && <span>You are settled up</span>}
      </div>
      {onOpenExpense && (
        <button type="button" className="cu-chat-expense-open" onClick={() => onOpenExpense(expense.id)}>
          View details
          <Icon name="down" size={18} />
        </button>
      )}
      {debt && onSettleUp && (
        <Button
          size="sm"
          className="cu-chat-expense-settle"
          disabled={!online?.allowed}
          onClick={() => onSettleUp(debt.toUserId)}
        >
          Settle {money(debt.amount)}
        </Button>
      )}
      {online?.reason && <span className="cu-chat-expense-note">{online.reason}</span>}
      <MessageMeta message={message} own={own} read={read} className="cu-chat-card-meta" />
    </div>
  );
}
