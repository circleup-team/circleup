import { useMemo, useState } from 'react';
import { Button, EmptyState, Input, Tabs } from '../../components/ui/index.ts';
import { MemberPhotosContext, memberPhotos } from '../../shared/photos/index.ts';
import { MemberProfileModal } from '../blocks/MemberProfileModal.tsx';
import { FriendRequests } from './FriendRequests.tsx';
import type { FriendsClient } from './friendsClient.ts';
import { useFriends } from './friendsContext.ts';
import { ListState } from './ListState.tsx';
import { PersonRow } from './PersonRow.tsx';
import type { FriendDto, FriendRequestDto } from './types.ts';
import { useFriendList } from './useFriendList.ts';
import './friends.css';

const loadFriends = (client: FriendsClient) => client.listFriends();

export type FriendsTab = 'friends' | 'pending';

export interface FriendsPageProps {
  tab: FriendsTab;
  onNavigate: (path: string) => void;
  /** Known already (tests). */
  initialFriends?: readonly FriendDto[];
  initialRequests?: readonly FriendRequestDto[];
}

function FriendList({ onNavigate, initial }: { onNavigate: (path: string) => void; initial?: readonly FriendDto[] }) {
  const { items, error, retry } = useFriendList(loadFriends, initial);
  const [search, setSearch] = useState('');
  const [opened, setOpened] = useState<FriendDto | null>(null);
  const photos = useMemo(() => memberPhotos(items ?? []), [items]);
  const wanted = search.trim().toLowerCase();
  const shown = (items ?? []).filter((friend) => friend.displayName.toLowerCase().includes(wanted));

  return (
    <MemberPhotosContext value={photos}>
      <ListState loading={items === null} error={error} onRetry={retry}>
        {items?.length === 0 ? (
          <EmptyState
            title="No friends yet"
            description="Add a friend by email or phone, or pick people from your groups."
            action={<Button onClick={() => onNavigate('/explore')}>Add friends</Button>}
          />
        ) : (
          <>
            <div className="cu-friends-toolbar">
              <Input
                type="search"
                aria-label="Search friends"
                placeholder="Search friends"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
              <Button onClick={() => onNavigate('/explore')}>Add friends</Button>
            </div>
            {shown.length === 0 ? (
              <p className="cu-friends-note">No friends match &quot;{search.trim()}&quot;.</p>
            ) : (
              <ul className="cu-friends-list" aria-label="Friends">
                {shown.map((friend) => (
                  <PersonRow
                    key={friend.userId}
                    userId={friend.userId}
                    name={friend.displayName}
                    onOpen={() => setOpened(friend)}
                  />
                ))}
              </ul>
            )}
          </>
        )}
      </ListState>
      <MemberProfileModal
        title="Profile"
        member={opened && { userId: opened.userId, displayName: opened.displayName }}
        onClose={() => setOpened(null)}
      />
    </MemberPhotosContext>
  );
}

/** My friends, and the requests that are still open. */
export function FriendsPage({ tab, onNavigate, initialFriends, initialRequests }: FriendsPageProps) {
  const { incomingCount } = useFriends();
  return (
    <div className="cu-friends-page">
      <Tabs<FriendsTab>
        ariaLabel="Friends and requests"
        value={tab}
        onChange={(next) => onNavigate(next === 'pending' ? '/friends/requests' : '/friends')}
        items={[
          { id: 'friends', label: 'Friends', panel: <FriendList onNavigate={onNavigate} initial={initialFriends} /> },
          {
            id: 'pending',
            label: 'Pending',
            badge: incomingCount > 0 ? incomingCount : undefined,
            panel: <FriendRequests initial={initialRequests} />,
          },
        ]}
      />
    </div>
  );
}
