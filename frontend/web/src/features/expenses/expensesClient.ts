type AuthorizedFetch = (path: string, init?: RequestInit) => Promise<Response>;

export type SplitMode = 'EQUAL' | 'AMOUNT' | 'PERCENT';

export interface Debt {
  fromUserId: string;
  toUserId: string;
  amount: number;
}

export interface Expense {
  id: string;
  title: string;
  paidBy: string;
  amount: number;
  currency: string;
  status: string;
  /** null on expenses made before it was stored. */
  splitType?: SplitMode | null;
  splits: { userId: string; share: number }[];
}

interface Balances {
  currency: string;
  balances: { userId: string; netAmount: number }[];
  simplifiedDebts: Debt[];
}

export interface ExpenseDraft {
  title: string;
  amount: string;
  splitType: SplitMode;
  participants: { userId: string; amount?: string; percent?: string }[];
}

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
      const body = await response.json().catch(() => null) as { message?: string } | null;
      throw new Error(body?.message || 'Expense request failed (' + response.status + ').');
    }
    return response.json() as Promise<T>;
  }

  return {
    list: () => request<{ items: Expense[] }>('/expenses'),
    get: (expenseId: string) => request<Expense>('/expenses/' + encodeURIComponent(expenseId), undefined, ''),
    balances: () => request<Balances>('/balances'),
    create: (draft: ExpenseDraft) =>
      request<Expense>('/expenses', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...draft, currency: 'INR' }),
      }),
    settle: (debt: Debt, key: string) =>
      request('/settlements', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key },
        body: JSON.stringify({ toUserId: debt.toUserId, amount: debt.amount }),
      }),
  };
}
