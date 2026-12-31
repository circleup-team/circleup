import { useMemo, useState } from 'react';
import { Button } from '../../components/ui/index.ts';
import { useAuth } from '../../shared/auth/index.ts';
import { isFlagOn } from '../../shared/flags/index.ts';
import { AddFriendForm } from '../friends/AddFriendForm.tsx';
import { FriendRequests } from '../friends/FriendRequests.tsx';
import { FriendSuggestions } from '../friends/FriendSuggestions.tsx';
import type { FriendRequestDto, FriendSuggestionDto } from '../friends/types.ts';
import { GroupFormModal } from '../groups/GroupFormModal.tsx';
import { emitGroupListEvent } from '../groups/groupListEvents.ts';
import { createGroupsClient } from '../groups/groupsClient.ts';
import '../friends/friends.css';

export interface ExploreFriendsPageProps {
  onNavigate: (path: string) => void;
  onOpenGroup?: (groupId: string) => void;
  onOpenInvites?: () => void;
  /** Shown in the place of a chat to someone who has none yet, so it says what it is and offers groups too. */
  isNewUserEmptyState?: boolean;
  /** Known already (tests). */
  initialSuggestions?: readonly FriendSuggestionDto[];
  initialRequests?: readonly FriendRequestDto[];
}

/** Finding friends: by email address or phone number, among the people in my groups, and the open requests. */
export function ExploreFriendsPage({
  onNavigate,
  onOpenGroup,
  onOpenInvites,
  isNewUserEmptyState = false,
  initialSuggestions,
  initialRequests,
}: ExploreFriendsPageProps) {
  const { authorizedFetch, apiBaseUrl } = useAuth();
  const groupsClient = useMemo(
    () => createGroupsClient(authorizedFetch, apiBaseUrl),
    [authorizedFetch, apiBaseUrl],
  );
  const [createOpen, setCreateOpen] = useState(false);

  const page = (
    <div className="cu-friends-page">
      {isNewUserEmptyState && <h1 className="cu-page-title">Find your friends</h1>}
      {isFlagOn('FEATURE_FRIENDS') && (
        <>
          <AddFriendForm />
          <FriendSuggestions
            empty="Nobody to suggest. People in your groups who are not your friends yet appear here."
            initial={initialSuggestions}
          />
          <FriendRequests hideWhenEmpty initial={initialRequests} />
        </>
      )}
      {isNewUserEmptyState && (
        <section className="cu-friends-section" aria-labelledby="cu-explore-groups">
          <h2 id="cu-explore-groups">Groups</h2>
          <div className="cu-groups-actions">
            <Button variant="secondary" onClick={() => setCreateOpen(true)}>
              New group
            </Button>
            <Button variant="secondary" onClick={onOpenInvites ?? (() => onNavigate('/invites'))}>
              Join via invite
            </Button>
          </div>
        </section>
      )}
      <GroupFormModal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        client={groupsClient}
        mode="create"
        onSaved={(created) => {
          emitGroupListEvent({ type: 'groups-changed' });
          if (onOpenGroup) onOpenGroup(created.id);
          else onNavigate(`/groups/${encodeURIComponent(created.id)}/chat`);
        }}
      />
    </div>
  );
  // On its own page the layout already scrolls.
  return isNewUserEmptyState ? <div className="cu-page-scroll">{page}</div> : page;
}
