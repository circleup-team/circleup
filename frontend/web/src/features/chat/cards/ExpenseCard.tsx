import { useEffect, useState } from 'react';
import { Button, Icon } from '../../../components/ui/index.ts';
import { isFlagOn } from '../../../shared/flags/index.ts';
import {
  createExpensesClient,
  debtToSettle,
  type Debt,
  type Expense,
  type SplitMode,
} from '../../expenses/expensesClient.ts';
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

/** An expense with the user's own share, and a button to what they owe in Expenses. */
export function ExpenseCard(props: MessageCardProps) {
  const { message, host } = props;
  if (!host || !message.referenceId || !isFlagOn('FEATURE_EXPENSE_CARDS')) return <Fallback {...props} />;
  return <LoadedExpenseCard {...props} host={host} expenseId={message.referenceId} />;
}

function Fallback(props: MessageCardProps) {
  return <PreviewCard {...props} icon="receipt" label="Expense" />;
}

function LoadedExpenseCard(props: MessageCardProps & { host: CardHost; expenseId: string }) {
  const { host, expenseId, message } = props;
  const { authorizedFetch, currentUserId } = host;
  const { groupId } = message;
  const [expense, setExpense] = useState<Expense | null>(null);
  /** undefined until known */
  const [debts, setDebts] = useState<Debt[] | undefined>(undefined);

  useEffect(() => {
    let current = true;
    const client = createExpensesClient(authorizedFetch, groupId);
    void (async () => {
      try {
        const loaded = await client.get(expenseId);
        if (!current) return;
        setExpense(loaded);
        if (!owesShare(loaded, currentUserId)) return;
        const { simplifiedDebts } = await client.balances();
        if (current) setDebts(simplifiedDebts);
      } catch {
        // The preview, or the expense without the balance, stays: a card must not break the chat.
      }
    })();
    return () => {
      current = false;
    };
  }, [authorizedFetch, groupId, expenseId, currentUserId]);

  if (!expense) return <Fallback {...props} />;
  return <ExpenseCardView {...props} expense={expense} debts={debts} />;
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
  const share = expense.splits.find((split) => split.userId === currentUserId)?.share;
  const owes = owesShare(expense, currentUserId);
  const debt = owes && debts ? debtToSettle(debts, currentUserId, expense.paidBy) : null;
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
        {debt && (
          <span>
            You owe {memberName(debt.toUserId)} <strong>{money(debt.amount)}</strong> in total
          </span>
        )}
        {owes && debts && !debt && <span>You are settled up</span>}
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
