import { Button, Icon } from '../../../components/ui/index.ts';
import { isFlagOn } from '../../../shared/flags/index.ts';
import { debtToSettle, type Debt, type Expense, type SplitMode } from '../../expenses/expensesClient.ts';
import { onlinePayment } from '../../payments/onlinePayments.ts';
import { MessageMeta } from './MessageMeta.tsx';
import { PreviewCard } from './PreviewCard.tsx';
import type { CardHost, MessageCardProps } from './types.ts';

const SPLIT_TEXT: Record<SplitMode, string> = {
  EQUAL: 'Split equally',
  AMOUNT: 'Split by exact amounts',
  PERCENT: 'Split by percentages',
};

function money(amount: number, currency = 'INR') {
  return new Intl.NumberFormat('en-IN', { style: 'currency', currency }).format(amount);
}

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
  return <ExpenseCardView {...props} host={host} expense={expense} debts={host.expenses?.debts} />;
}

export function ExpenseCardView({
  message,
  own,
  read,
  host,
  expense,
  debts,
}: MessageCardProps & { host: CardHost; expense: Expense; debts?: readonly Debt[] }) {
  const { currentUserId, memberName, onSettleUp, paymentRule = null } = host;
  const cancelled = expense.status === 'CANCELLED';
  const split = expense.splits.find(({ userId }) => userId === currentUserId);
  const share = split?.share;
  const outstanding = owesShare(expense, currentUserId) ? split?.outstanding : undefined;
  // Settling up pays the whole balance with a member, which can be more than this expense.
  const debt = outstanding && debts ? debtToSettle(debts, currentUserId, expense.paidBy) : null;
  const online = debt && onlinePayment(paymentRule, debt.amount, expense.currency);
  const people = expense.splits.length;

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
