import { useCallback } from 'react';
import { useLiveData } from '../chat/cards/useLiveData.ts';
import { createExpensesClient, type Expense, type Settlement } from './expensesClient.ts';

type AuthorizedFetch = (path: string, init?: RequestInit) => Promise<Response>;

/** The expenses of a group as they are now, shared by all its expense cards. */
export interface GroupExpenses {
  byId: ReadonlyMap<string, Expense>;
}

export function useGroupExpenses(authorizedFetch: AuthorizedFetch, groupId: string, enabled: boolean) {
  const load = useCallback(async (): Promise<GroupExpenses> => {
    const { items } = await createExpensesClient(authorizedFetch, groupId).list();
    return { byId: new Map(items.map((item) => [item.id, item])) };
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
