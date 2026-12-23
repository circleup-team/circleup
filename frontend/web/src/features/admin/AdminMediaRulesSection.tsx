import { useCallback } from 'react';
import type { AdminClient } from './adminClient.ts';
import { AdminServiceRulesSection } from './AdminServiceRulesSection.tsx';
import { MEDIA_RULES_CONFIG, type MediaRuleKey, type RuleValues } from './serviceRules.ts';
import type { MediaRuleDto, RuleScope } from './types.ts';

export interface AdminMediaRulesSectionProps {
  client: AdminClient;
}

/** R-MED-1 to R-MED-4, stored by Media Service. */
export function AdminMediaRulesSection({ client }: AdminMediaRulesSectionProps) {
  const loadRules = useCallback(() => client.listMediaRules(), [client]);
  const saveRules = useCallback(
    (scope: RuleScope, scopeId: string, values: RuleValues<MediaRuleKey>) =>
      client.updateMediaRules(scope, scopeId, {
        mediaEnabled: values.mediaEnabled as boolean | null,
        maxFileSizeMb: values.maxFileSizeMb as number | null,
        maxAlbumsPerGroup: values.maxAlbumsPerGroup as number | null,
        maxItemsPerAlbum: values.maxItemsPerAlbum as number | null,
      }),
    [client],
  );

  return (
    <AdminServiceRulesSection<MediaRuleKey, MediaRuleDto>
      config={MEDIA_RULES_CONFIG}
      loadRules={loadRules}
      saveRules={saveRules}
    />
  );
}
