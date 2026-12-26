import { useCallback } from 'react';
import type { AdminClient } from './adminClient.ts';
import { AdminServiceRulesSection } from './AdminServiceRulesSection.tsx';
import { CALL_RULES_CONFIG, type CallRuleKey, type RuleValues } from './serviceRules.ts';
import type { CallRuleDto, RuleScope } from './types.ts';

export interface AdminCallRulesSectionProps {
  client: AdminClient;
}

/** R-CALL-1 to R-CALL-4, stored by Call Service. */
export function AdminCallRulesSection({ client }: AdminCallRulesSectionProps) {
  const loadRules = useCallback(() => client.listCallRules(), [client]);
  const saveRules = useCallback(
    (scope: RuleScope, scopeId: string, values: RuleValues<CallRuleKey>) =>
      client.updateCallRules(scope, scopeId, {
        callsEnabled: values.callsEnabled as boolean | null,
        maxParticipants: values.maxParticipants as number | null,
        maxDurationMinutes: values.maxDurationMinutes as number | null,
        videoAllowed: values.videoAllowed as boolean | null,
        directCallsEnabled: values.directCallsEnabled as boolean | null,
      }),
    [client],
  );

  return (
    <AdminServiceRulesSection<CallRuleKey, CallRuleDto>
      config={CALL_RULES_CONFIG}
      loadRules={loadRules}
      saveRules={saveRules}
    />
  );
}
