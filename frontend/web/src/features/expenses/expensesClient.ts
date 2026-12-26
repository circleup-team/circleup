import type {
  Balances,
  Debt,
  Expense,
  ExpenseDraft,
  SettlementDraft,
  SettlementRecord,
  SharePayment,
  SplitMode,
  SplitParticipantDraft,
  SplitPreview,
} from './expenseLogic.ts';

type AuthorizedFetch = (path: string, init?: RequestInit) => Promise<Response>;

/** Alias matching chat payment cards and useGroupPayments on main. */
export type Settlement = SettlementRecord;

export type {
  Balances,
  Debt,
  Expense,
  ExpenseDraft,
  SettlementDraft,
  SettlementRecord,
  SharePayment,
  SplitMode,
  SplitParticipantDraft,
  SplitPreview,
};

/**
 * What the user has to pay now. Settling up pays the group's simplified debts, so this can be more or
 * less than their share of one expense, and even go to somebody other than its payer.
 */
export function debtToSettle(debts: readonly Debt[], userId: string | null, payerId: string): Debt | null {
  const mine = debts.filter((debt) => debt.fromUserId === userId);
  return mine.find((debt) => debt.toUserId === payerId) ?? mine[0] ?? null;
}

export function createExpensesClient(fetch: AuthorizedFetch, groupId: string) {
  const path = '/groups/' + encodeURIComponent(groupId);

  async function request<T>(route: string, init?: RequestInit, base = path): Promise<T> {
    const response = await fetch(base + route, init);
    if (!response.ok) {
      const body = (await response.json().catch(() => null)) as { message?: string } | null;
      throw new Error(body?.message || 'Expense request failed (' + response.status + ').');
    }
    return response.json() as Promise<T>;
  }

  return {
    list: () => request<{ items: Expense[]; total?: number }>('/expenses'),
    get: (expenseId: string) => request<Expense>('/expenses/' + encodeURIComponent(expenseId), undefined, ''),
    balances: () => request<Balances>('/balances'),
    /** The latest payments, newest first. */
    settlements: () => request<{ items: Settlement[] }>('/settlements'),
    listSettlements: () => request<{ items: SettlementRecord[] }>('/settlements'),
    previewSplit: (draft: Omit<ExpenseDraft, 'title' | 'description' | 'paidBy'>) =>
      request<SplitPreview>(
        '/expenses/preview-split',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...draft, currency: draft.currency || 'INR' }),
        },
        '',
      ),
    /** A retry with the same key returns the expense the first try saved. */
    create: (draft: ExpenseDraft, key?: string) =>
      request<Expense>('/expenses', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(key ? { 'Idempotency-Key': key } : {}),
        },
        body: JSON.stringify({ ...draft, currency: draft.currency || 'INR' }),
      }),
    update: (expenseId: string, draft: ExpenseDraft) =>
      request<Expense>(
        '/expenses/' + encodeURIComponent(expenseId),
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...draft, currency: draft.currency || 'INR' }),
        },
        '',
      ),
    /** Takes an expense out of the list, and cancels it if something is still to be paid. */
    remove: (expenseId: string) =>
      request<Expense>('/expenses/' + encodeURIComponent(expenseId) + '?remove=true', { method: 'DELETE' }, ''),
    /** Notifies everyone who has not paid their share; the payer only, once an hour. */
    remind: (expenseId: string) =>
      request<{ remindedUserIds: string[] }>(
        '/expenses/' + encodeURIComponent(expenseId) + '/remind',
        { method: 'POST' },
        '',
      ),
    settle: (debt: SettlementDraft, key: string) =>
      request('/settlements', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key },
        body: JSON.stringify({
          toUserId: debt.toUserId,
          amount: debt.amount,
          ...(debt.fromUserId ? { fromUserId: debt.fromUserId } : {}),
          ...(debt.onBehalfOfUserId ? { onBehalfOfUserId: debt.onBehalfOfUserId } : {}),
          ...(debt.expenseId ? { expenseId: debt.expenseId } : {}),
          ...(debt.note ? { note: debt.note } : {}),
        }),
      }),
  };
}
