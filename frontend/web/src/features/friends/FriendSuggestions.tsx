import { useMemo, useState } from 'react';
import { Alert, Button } from '../../components/ui/index.ts';
import { MemberPhotosContext, memberPhotos } from '../../shared/photos/index.ts';
import type { FriendsClient } from './friendsClient.ts';
import { sharedGroupsText } from './friendLogic.ts';
import { ListState } from './ListState.tsx';
import { PersonRow } from './PersonRow.tsx';
import type { FriendSuggestionDto } from './types.ts';
import { useFriendActions } from './useFriendActions.ts';
import { useFriendList } from './useFriendList.ts';

const SHOWN_FIRST = 10;
const loadSuggestions = (client: FriendsClient) => client.listSuggestions();

export interface FriendSuggestionsProps {
  /** What to say when there is nobody to suggest; without it nothing at all is shown then. */
  empty?: string;
  onSent?: () => void;
  /** Known already (tests). */
  initial?: readonly FriendSuggestionDto[];
}

/** People in my groups who are no friends yet. Whoever was asked leaves the list. */
export function FriendSuggestions({ empty, onSent, initial }: FriendSuggestionsProps) {
  const { items, error, retry } = useFriendList(loadSuggestions, initial);
  const actions = useFriendActions();
  const [all, setAll] = useState(false);
  const photos = useMemo(() => memberPhotos(items ?? []), [items]);
  const shown = all ? (items ?? []) : (items ?? []).slice(0, SHOWN_FIRST);

  if (!empty && !error && !items?.length) return null;
  return (
    <MemberPhotosContext value={photos}>
      <section className="cu-friends-section" aria-labelledby="cu-friends-suggestions">
        <h2 id="cu-friends-suggestions">People you may know</h2>
        {actions.error && (
          <Alert tone="danger" onDismiss={actions.clearError}>
            {actions.error}
          </Alert>
        )}
        <ListState loading={items === null} error={error} onRetry={retry}>
          {shown.length === 0 ? (
            <p className="cu-friends-note">{empty}</p>
          ) : (
            <ul className="cu-friends-list">
              {shown.map((person) => (
                <PersonRow
                  key={person.userId}
                  userId={person.userId}
                  name={person.displayName}
                  detail={sharedGroupsText(person)}
                >
                  <Button
                    variant="secondary"
                    loading={actions.busy === person.userId}
                    disabled={actions.busy !== null}
                    aria-label={`Add ${person.displayName}`}
                    onClick={() =>
                      void actions.add(person.userId, { userId: person.userId }).then((sent) => sent && onSent?.())
                    }
                  >
                    Add
                  </Button>
                </PersonRow>
              ))}
            </ul>
          )}
          {!all && (items?.length ?? 0) > SHOWN_FIRST && (
            <Button variant="ghost" onClick={() => setAll(true)}>
              Show all
            </Button>
          )}
        </ListState>
      </section>
    </MemberPhotosContext>
  );
}
