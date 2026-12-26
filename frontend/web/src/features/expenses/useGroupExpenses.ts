import { useCallback } from 'react';
import { useLiveData } from '../chat/cards/useLiveData.ts';
import { createExpensesClient, type Debt, type Expense, type Settlement } from './expensesClient.ts';

type AuthorizedFetch = (path: string, init?: RequestInit) => Promise<Response>;

/** The expenses of a group as they are now, shared by all its expense cards. */
export interface GroupExpenses {
  byId: ReadonlyMap<string, Expense>;
  /** What the group's members have to pay to be even. */
  debts: readonly Debt[];
}

export function useGroupExpenses(authorizedFetch: AuthorizedFetch, groupId: string, enabled: boolean) {
  const load = useCallback(async (): Promise<GroupExpenses> => {
    const client = createExpensesClient(authorizedFetch, groupId);
    const [{ items }, { simplifiedDebts }] = await Promise.all([client.list(), client.balances()]);
    return { byId: new Map(items.map((item) => [item.id, item])), debts: simplifiedDebts };
  }, [authorizedFetch, groupId]);
  const { data: expenses, refresh } = useLiveData(load, enabled);
  return { expenses, refresh };
}

/** The payments between the members by ID, for the payment cards. */
export function useGroupPayments(authorizedFetch: AuthorizedFetch, groupId: string, enabled: boolean) {
  const load = useCallback(async (): Promise<ReadonlyMap<string, Settlement>> => {
    const { items } = await createExpensesClient(authorizedFetch, groupId).settlements();
    return new Map(items.map((item) => [item.id, item]));
  }, [authorizedFetch, groupId]);
  const { data: payments, refresh } = useLiveData(load, enabled);
  return { payments, refresh };
}
