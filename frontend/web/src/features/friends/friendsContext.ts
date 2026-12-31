import { createContext, useContext } from 'react';

export interface FriendsContextValue {
  /** Requests waiting for my answer. */
  incomingCount: number;
  /** Goes up whenever friends, requests or blocks changed; lists load again then. */
  version: number;
  /** Tells everyone who shows friends that something changed. */
  changed: () => void;
}

const NONE: FriendsContextValue = { incomingCount: 0, version: 0, changed: () => undefined };

export const FriendsContext = createContext<FriendsContextValue>(NONE);

export function useFriends(): FriendsContextValue {
  return useContext(FriendsContext);
}
