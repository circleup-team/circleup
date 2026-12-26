import { useMemo, useState } from 'react';
import { Button } from '../../components/ui/index.ts';
import { useAuth } from '../../shared/auth/index.ts';
import { GroupFormModal } from './GroupFormModal.tsx';
import { emitGroupListEvent } from './groupListEvents.ts';
import { createGroupsClient } from './groupsClient.ts';

export interface GroupsListPageProps {
  onOpenGroup: (groupId: string) => void;
  onOpenInvites: () => void;
}

/** The right panel while no group is open; the groups themselves are in the left panel. */
export function GroupsListPage({ onOpenGroup, onOpenInvites }: GroupsListPageProps) {
  const { authorizedFetch, apiBaseUrl } = useAuth();
  const client = useMemo(() => createGroupsClient(authorizedFetch, apiBaseUrl), [authorizedFetch, apiBaseUrl]);
  const [createOpen, setCreateOpen] = useState(false);

  return (
    <div className="cu-no-page">
      <p className="cu-no-page-pill">Select a chat to start messaging</p>
      <div className="cu-no-page-actions">
        <Button size="sm" onClick={() => setCreateOpen(true)}>
          New group
        </Button>
        <Button variant="secondary" size="sm" onClick={onOpenInvites}>
          Join via invite
        </Button>
      </div>
      <GroupFormModal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        client={client}
        mode="create"
        onSaved={(created) => {
          emitGroupListEvent({ type: 'groups-changed' });
          onOpenGroup(created.id);
        }}
      />
    </div>
  );
}
