import { useState, type ReactNode } from 'react';
import { Alert, Button, Modal } from '../../components/ui/index.ts';
import type { GroupMemberDto } from '../groups/types.ts';
import {
  canDeleteExpense,
  canEditExpense,
  expenseShares,
  formatMoney,
  isFinished,
  unitsToAmount,
  type Expense,
} from './expenseLogic.ts';
import type { createExpensesClient } from './expensesClient.ts';
import type { ExpenseMember } from './GroupExpensesPanel.tsx';
import { SplitForm } from './SplitForm.tsx';

interface Options {
  client: ReturnType<typeof createExpensesClient>;
  members: readonly { userId: string; displayName?: string | null; role?: GroupMemberDto['role'] }[];
  user: { id: string; role?: string } | null | undefined;
  memberName: (userId: string) => string;
  /** Something was saved or deleted. */
  onChanged: () => void;
  /** After a delete, for the window the expense was opened in. */
  onDeleted?: () => void;
}

export interface ExpenseActions {
  /** Missing where the user may not do it. */
  editFor: (expense: Expense) => (() => void) | undefined;
  deleteFor: (expense: Expense) => (() => void) | undefined;
  askToDelete: (expenses: Expense[]) => void;
  /** One of the windows is open. */
  active: boolean;
  windows: ReactNode;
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

/** Editing and deleting expenses, on the Expenses page and from their cards in the chat. */
export function useExpenseActions({ client, members, user, memberName, onChanged, onDeleted }: Options): ExpenseActions {
  const [editing, setEditing] = useState<Expense | null>(null);
  const [deleting, setDeleting] = useState<Expense[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const me = user?.id ?? '';
  const groupRole = members.find((member) => member.userId === me)?.role;
  const isAdmin = user?.role === 'ADMIN' || groupRole === 'OWNER' || groupRole === 'ADMIN';

  async function run(action: () => Promise<unknown>, done: () => void) {
    setBusy(true);
    setError('');
    try {
      await action();
      done();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'That did not work. Try again.');
    } finally {
      setBusy(false);
      onChanged();
    }
  }

  function askToDelete(expenses: Expense[]) {
    setError('');
    setDeleting(expenses);
  }

  return {
    editFor: (expense) =>
      canEditExpense(expense, me)
        ? () => {
            setError('');
            setEditing(expense);
          }
        : undefined,
    deleteFor: (expense) => (canDeleteExpense(expense, me, isAdmin) ? () => askToDelete([expense]) : undefined),
    askToDelete,
    active: Boolean(editing || deleting),
    windows: (
      <>
        {editing && (
          <SplitForm
            members={members as readonly ExpenseMember[]}
            currentUserId={me}
            currency={editing.currency || 'INR'}
            editing={editing}
            busy={busy}
            error={error}
            memberName={memberName}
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
                        onDeleted?.();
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
      </>
    ),
  };
}
