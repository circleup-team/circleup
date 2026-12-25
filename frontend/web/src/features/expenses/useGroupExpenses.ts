import { useCallback, useEffect, useRef, useState } from 'react';
import { createExpensesClient, type Debt, type Expense } from './expensesClient.ts';

/** The expenses of a group as they are now, shared by all its expense cards. */
export interface GroupExpenses {
  byId: ReadonlyMap<string, Expense>;
  /** What the group's members have to pay to be even. */
  debts: readonly Debt[];
}

/**
 * Loads the group's expenses once {@code enabled}, and again on {@code refresh}. Refreshes that come in
 * while one is loading become a single one after it, so the last answer is never older than the last
 * change. What was loaded stays when a refresh fails.
 */
export function useGroupExpenses(
  authorizedFetch: (path: string, init?: RequestInit) => Promise<Response>,
  groupId: string,
  enabled: boolean,
): { expenses: GroupExpenses | null; refresh: () => void } {
  const [expenses, setExpenses] = useState<GroupExpenses | null>(null);
  const refreshRef = useRef<() => void>(() => undefined);

  useEffect(() => {
    if (!enabled) return;
    const client = createExpensesClient(authorizedFetch, groupId);
    let current = true;
    let loading = false;
    let again = false;
    const load = async () => {
      if (loading) {
        again = true;
        return;
      }
      loading = true;
      do {
        again = false;
        try {
          const [{ items }, { simplifiedDebts }] = await Promise.all([client.list(), client.balances()]);
          if (current) setExpenses({ byId: new Map(items.map((item) => [item.id, item])), debts: simplifiedDebts });
        } catch {
          // The cards keep what they show: they must not break the chat.
        }
      } while (again && current);
      loading = false;
    };
    refreshRef.current = () => void load();
    void load();
    return () => {
      current = false;
      refreshRef.current = () => undefined;
    };
  }, [authorizedFetch, groupId, enabled]);

  const refresh = useCallback(() => refreshRef.current(), []);
  return { expenses, refresh };
}
