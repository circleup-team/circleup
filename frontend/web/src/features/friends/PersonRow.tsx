import type { ReactNode } from 'react';
import { UserAvatar } from '../../shared/photos/index.ts';
import './friends.css';

export interface PersonRowProps {
  /** Not known for a request to an address or number. */
  userId?: string | null;
  name: string;
  detail?: string;
  /** Opens their profile. */
  onOpen?: () => void;
  children?: ReactNode;
}

/** One person of a list: photo, name, a line under it, and what can be done at the right. */
export function PersonRow({ userId, name, detail, onOpen, children }: PersonRowProps) {
  const person = (
    <>
      <UserAvatar id={userId ?? name} name={name} size={42} />
      <span className="cu-friends-person">
        <span className="cu-friends-name">{name}</span>
        {detail && <span className="cu-friends-detail">{detail}</span>}
      </span>
    </>
  );
  return (
    <li className="cu-friends-row">
      {onOpen ? (
        <button type="button" className="cu-friends-open" onClick={onOpen}>
          {person}
        </button>
      ) : (
        <span className="cu-friends-open">{person}</span>
      )}
      {children && <span className="cu-friends-actions">{children}</span>}
    </li>
  );
}
