import { Avatar, Button, Icon } from '../../components/ui/index.ts';
import { displayNameFor } from './callNames.ts';
import {
  canRing,
  describePersonState,
  ringAgainIds,
  type CallPerson,
} from './callPeople.ts';

export interface CallPeoplePanelProps {
  people: readonly CallPerson[];
  names: ReadonlyMap<string, string>;
  selfId: string;
  busyIds: ReadonlySet<string>;
  onRing: (userIds: string[] | null) => void;
  onClose: () => void;
}

/** Everyone who may be in the call, with a Ring button for those who are not. */
export function CallPeoplePanel({ people, names, selfId, busyIds, onRing, onClose }: CallPeoplePanelProps) {
  const away = people.filter(({ state }) => canRing(state));
  return (
    <aside className="cu-call-people" aria-label="People">
      <div className="cu-call-people-head">
        <h3>People</h3>
        <button type="button" className="cu-call-people-close" aria-label="Close people" onClick={onClose}>
          <Icon name="close" size={20} />
        </button>
      </div>
      <ul>
        {people.map(({ userId, state }) => {
          const name = displayNameFor(userId, names, selfId);
          return (
            <li key={userId}>
              <Avatar id={userId} name={name} size={38} />
              <span className="cu-call-people-name">
                <strong>{name}</strong>
                <small data-state={state}>{describePersonState(state)}</small>
              </span>
              {canRing(state) && userId !== selfId && (
                <Button
                  size="sm"
                  aria-label={`Ring ${name}`}
                  loading={busyIds.has(userId)}
                  onClick={() => onRing([userId])}
                >
                  Ring
                </Button>
              )}
            </li>
          );
        })}
      </ul>
      {away.length > 1 && (
        <Button className="cu-call-people-all" disabled={busyIds.size > 0} onClick={() => onRing(null)}>
          Ring everyone
        </Button>
      )}
    </aside>
  );
}

/** Shown to someone who is alone in the call with nobody being rung. */
export function AloneNotice({
  people,
  names,
  busy,
  onRing,
  onChoose,
}: {
  people: readonly CallPerson[];
  names: ReadonlyMap<string, string>;
  busy: boolean;
  onRing: (userIds: string[]) => void;
  onChoose: () => void;
}) {
  const ids = ringAgainIds(people);
  if (people.some(({ state }) => state === 'ringing')) return null;
  const only = ids.length === 1 ? people.find(({ userId }) => userId === ids[0]) : undefined;
  return (
    <div className="cu-call-notices">
      <div className="cu-call-notice" role="status">
        <div>
          <strong>You are the only one here</strong>
          {only && (
            <p>
              {displayNameFor(only.userId, names)}: {describePersonState(only.state).toLowerCase()}.
            </p>
          )}
        </div>
        <div className="cu-call-notice-actions">
          {people.length > 2 && (
            <Button variant="secondary" size="sm" onClick={onChoose}>
              Choose people
            </Button>
          )}
          {ids.length > 0 && (
            <Button size="sm" loading={busy} onClick={() => onRing(ids)}>
              Ring again
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
