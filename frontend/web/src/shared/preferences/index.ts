import { useSyncExternalStore } from 'react';

/** A choice kept in this browser and shown the same everywhere on the page. */
export interface Preference<T extends string> {
  get(): T;
  set(value: T): void;
  subscribe(listener: () => void): () => void;
}

export function createPreference<T extends string>(
  key: string,
  values: readonly T[],
  fallback: T,
  storage: () => Pick<Storage, 'getItem' | 'setItem'> | undefined = () => globalThis.localStorage,
): Preference<T> {
  const listeners = new Set<() => void>();
  let value: T | undefined;
  const read = (): T => {
    try {
      const stored = storage()?.getItem(key) as T | null | undefined;
      return stored && values.includes(stored) ? stored : fallback;
    } catch {
      return fallback;
    }
  };
  return {
    get: () => (value ??= read()),
    set(next) {
      value = next;
      try {
        storage()?.setItem(key, next);
      } catch {
        // Private browsing: the choice lasts until the page is closed.
      }
      listeners.forEach((listener) => listener());
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

export function usePreference<T extends string>(preference: Preference<T>): T {
  return useSyncExternalStore(preference.subscribe, preference.get, preference.get);
}

export type GroupSort = 'recent' | 'createdAt' | 'name';

/** Order of the group list. */
export const groupSort = createPreference<GroupSort>('circleup.groupSort', ['recent', 'createdAt', 'name'], 'recent');

export type TimeFormat = '24h' | '12h';

/** "14:05" or "2:05 PM", everywhere in the app. */
export const timeFormat = createPreference<TimeFormat>('circleup.timeFormat', ['24h', '12h'], '24h');

/** The chosen clock, for {@code Intl} and {@code toLocaleString} options. */
export const clockOptions = (): { hourCycle: 'h12' | 'h23' } => ({ hourCycle: timeFormat.get() === '12h' ? 'h12' : 'h23' });

/** "14:05" or "2:05 PM", in the viewer's time zone. */
export function formatClock(date: Date): string {
  const minutes = String(date.getMinutes()).padStart(2, '0');
  const hours = date.getHours();
  if (timeFormat.get() === '24h') return `${String(hours).padStart(2, '0')}:${minutes}`;
  return `${hours % 12 || 12}:${minutes} ${hours < 12 ? 'AM' : 'PM'}`;
}

/** A short sound for a new message in a group that is not muted. */
export const messageSound = createPreference<'on' | 'off'>('circleup.messageSound', ['on', 'off'], 'on');
