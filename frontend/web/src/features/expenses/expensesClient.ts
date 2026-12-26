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
  /** outstanding: what the member still owes on this expense; only in the group's list. */
  splits: { userId: string; share: number; outstanding?: number }[];
}

/** A payment between two members, recorded by hand or paid online. */
export interface Settlement {
  id: string;
  fromUserId: string;
  toUserId: string;
  amount: number;
  currency: string;
  createdAt: string;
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

  async function request<T>(route: string, init?: RequestInit): Promise<T> {
    const response = await fetch(path + route, init);
    if (!response.ok) {
      const body = await response.json().catch(() => null) as { message?: string } | null;
      throw new Error(body?.message || 'Expense request failed (' + response.status + ').');
    }
    return response.json() as Promise<T>;
  }

  return {
    list: () => request<{ items: Expense[] }>('/expenses'),
    balances: () => request<Balances>('/balances'),
    /** The latest payments, newest first. */
    settlements: () => request<{ items: Settlement[] }>('/settlements'),
    /** A retry with the same key returns the expense the first try saved. */
    create: (draft: ExpenseDraft, key: string) =>
      request<Expense>('/expenses', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key },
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
