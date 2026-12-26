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
    create: (draft: ExpenseDraft) =>
      request<Expense>('/expenses', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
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
    cancel: (expenseId: string) =>
      request<Expense>('/expenses/' + encodeURIComponent(expenseId), { method: 'DELETE' }, ''),
    listSettlements: () => request<{ items: SettlementRecord[] }>('/settlements'),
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
