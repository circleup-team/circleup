import { useCallback } from 'react';
import type { AdminClient } from './adminClient.ts';
import { AdminServiceRulesSection } from './AdminServiceRulesSection.tsx';
import { EXPENSE_RULES_CONFIG, type ExpenseRuleKey, type RuleValues } from './serviceRules.ts';
import type { ExpenseRuleDto, RuleScope } from './types.ts';

export interface AdminExpenseRulesSectionProps {
  client: AdminClient;
}

/** R-EXP-1 to R-EXP-3, stored by Expense Service. */
export function AdminExpenseRulesSection({ client }: AdminExpenseRulesSectionProps) {
  const loadRules = useCallback(() => client.listExpenseRules(), [client]);
  const saveRules = useCallback(
    (scope: RuleScope, scopeId: string, values: RuleValues<ExpenseRuleKey>) =>
      client.updateExpenseRules(scope, scopeId, {
        expensesEnabled: values.expensesEnabled as boolean | null,
        maxExpenseAmountCents: values.maxExpenseAmountCents as number | null,
        maxParticipantsPerExpense: values.maxParticipantsPerExpense as number | null,
      }),
    [client],
  );

  return (
    <AdminServiceRulesSection<ExpenseRuleKey, ExpenseRuleDto>
      config={EXPENSE_RULES_CONFIG}
      loadRules={loadRules}
      saveRules={saveRules}
    />
  );
}
