import { useCallback } from 'react';
import type { AdminClient } from './adminClient.ts';
import { AdminServiceRulesSection } from './AdminServiceRulesSection.tsx';
import { EVENT_RULES_CONFIG, type EventRuleKey, type RuleValues } from './serviceRules.ts';
import type { EventRuleDto, RuleScope } from './types.ts';

export interface AdminEventRulesSectionProps {
  client: AdminClient;
}

/** R-EVT-1 to R-EVT-3, stored by Events Service. */
export function AdminEventRulesSection({ client }: AdminEventRulesSectionProps) {
  const loadRules = useCallback(() => client.listEventRules(), [client]);
  const saveRules = useCallback(
    (scope: RuleScope, scopeId: string, values: RuleValues<EventRuleKey>) =>
      client.updateEventRules(scope, scopeId, {
        eventsEnabled: values.eventsEnabled as boolean | null,
        maxUpcomingEventsPerGroup: values.maxUpcomingEventsPerGroup as number | null,
        maxRemindersPerEvent: values.maxRemindersPerEvent as number | null,
      }),
    [client],
  );

  return (
    <AdminServiceRulesSection<EventRuleKey, EventRuleDto>
      config={EVENT_RULES_CONFIG}
      loadRules={loadRules}
      saveRules={saveRules}
    />
  );
}
