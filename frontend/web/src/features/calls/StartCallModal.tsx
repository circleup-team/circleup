import { useState } from 'react';
import { createPortal } from 'react-dom';
import { Avatar, Button, Icon, Modal } from '../../components/ui/index.ts';
import type { CallType } from './types.ts';
import './calls.css';

/** From this many people on, the list can be searched. */
const SEARCH_FROM = 8;

export interface StartCallModalProps {
  type: CallType;
  /** The other members of the group. */
  people: readonly { userId: string; name: string }[];
  busy: boolean;
  /** {@code null} calls everyone. */
  onStart: (memberIds: string[] | null) => void;
  onClose: () => void;
}

/** Before a group call: call everyone, or only the members chosen here. */
export function StartCallModal(props: StartCallModalProps) {
  // Over the whole page, also when opened from a header with its own stacking.
  return typeof document === 'undefined' ? <StartCallView {...props} /> : createPortal(<StartCallView {...props} />, document.body);
}

export function StartCallView({ type, people, busy, onStart, onClose }: StartCallModalProps) {
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const [query, setQuery] = useState('');
  const wanted = query.trim().toLowerCase();
  const shown = wanted ? people.filter((person) => person.name.toLowerCase().includes(wanted)) : people;
  const icon = type === 'VIDEO' ? 'video' : 'phone';

  function toggle(userId: string) {
    const next = new Set(chosen);
    if (!next.delete(userId)) next.add(userId);
    setChosen(next);
  }

  return (
    <Modal
      open
      onClose={onClose}
      size="sm"
      title={type === 'VIDEO' ? 'Start a video call' : 'Start an audio call'}
      subtitle="Only the people you call are rung. The others can still join from the group."
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button
            disabled={chosen.size === 0}
            loading={busy && chosen.size > 0}
            onClick={() => onStart(chosen.size === people.length ? null : Array.from(chosen))}
          >
            {chosen.size === 0 ? 'Call selected' : `Call ${chosen.size} ${chosen.size === 1 ? 'person' : 'people'}`}
          </Button>
        </>
      }
    >
      <button type="button" className="cu-call-everyone" disabled={busy} onClick={() => onStart(null)}>
        <span className="cu-call-everyone-icon" aria-hidden="true">
          <Icon name={icon} />
        </span>
        <span>
          <strong>Call everyone</strong>
          <small>{people.length} people will be rung</small>
        </span>
      </button>
      <p className="cu-call-pick-title">Or choose who to call</p>
      {people.length >= SEARCH_FROM && (
        <input
          type="search"
          className="cu-call-pick-search"
          placeholder="Search members"
          aria-label="Search members"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      )}
      <ul className="cu-call-pick-list">
        {shown.map((person) => (
          <li key={person.userId}>
            <label className="cu-call-pick">
              <Avatar id={person.userId} name={person.name} size={38} />
              <span>{person.name}</span>
              <input
                type="checkbox"
                checked={chosen.has(person.userId)}
                disabled={busy}
                onChange={() => toggle(person.userId)}
              />
            </label>
          </li>
        ))}
        {shown.length === 0 && <li className="cu-call-pick-none">Nobody found.</li>}
      </ul>
    </Modal>
  );
}
