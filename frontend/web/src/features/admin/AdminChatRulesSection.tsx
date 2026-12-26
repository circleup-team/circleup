import { useCallback } from 'react';
import type { AdminClient } from './adminClient.ts';
import { AdminServiceRulesSection } from './AdminServiceRulesSection.tsx';
import { CHAT_RULES_CONFIG, type ChatRuleKey, type RuleValues } from './serviceRules.ts';
import type { ChatRuleDto, RuleScope } from './types.ts';

export interface AdminChatRulesSectionProps {
  client: AdminClient;
}

/** R-CHAT-1 to R-CHAT-3, stored by Chat Service. */
/** R-CHAT-1 to R-CHAT-4, stored by Chat Service. */
export function AdminChatRulesSection({ client }: AdminChatRulesSectionProps) {
  const loadRules = useCallback(() => client.listChatRules(), [client]);
  const saveRules = useCallback(
    (scope: RuleScope, scopeId: string, values: RuleValues<ChatRuleKey>) =>
      client.updateChatRules(scope, scopeId, {
        chatEnabled: values.chatEnabled as boolean | null,
        maxMessageLength: values.maxMessageLength as number | null,
        maxMessagesPerMinute: values.maxMessagesPerMinute as number | null,
        directMessagesEnabled: values.directMessagesEnabled as boolean | null,
      }),
    [client],
  );

  return (
    <AdminServiceRulesSection<ChatRuleKey, ChatRuleDto>
      config={CHAT_RULES_CONFIG}
      loadRules={loadRules}
      saveRules={saveRules}
    />
  );
}
