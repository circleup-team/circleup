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
import { PeoplePicture } from './PeoplePicture.tsx';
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

  const friends = isFlagOn('FEATURE_FRIENDS') && (
    <>
      <AddFriendForm />
      <FriendSuggestions
        empty={
          isNewUserEmptyState
            ? undefined
            : 'Nobody to suggest. People in your groups who are not your friends yet appear here.'
        }
        initial={initialSuggestions}
      />
      <FriendRequests hideWhenEmpty initial={initialRequests} />
    </>
  );
  // On its own page the layout already scrolls.
  if (!isNewUserEmptyState) return <div className="cu-friends-page">{friends}</div>;

  return (
    <section className="cu-explore-page" aria-labelledby="cu-explore-title">
      <div className="cu-explore-stack">
        <PeoplePicture />
        <h1 id="cu-explore-title">Find your friends</h1>
        <div className="cu-friends-page cu-explore-panel">
          {friends}
          <div className="cu-explore-groups">
            <Button variant="secondary" onClick={() => setCreateOpen(true)}>
              New group
            </Button>
            <Button variant="secondary" onClick={onOpenInvites ?? (() => onNavigate('/invites'))}>
              Join via invite
            </Button>
          </div>
          <Button variant="ghost" className="cu-explore-tour" onClick={() => onNavigate('/tour')}>
            Take the tour
          </Button>
        </div>
      </div>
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
    </section>
  );
}
