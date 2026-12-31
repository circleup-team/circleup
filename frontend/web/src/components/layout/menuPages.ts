import { isFlagOn } from '../../shared/flags/index.ts';
import type { IconName } from '../ui/index.ts';
import type { NavItem } from './AppLayout.tsx';

const NAV_ICONS: Record<string, IconName> = {
  friends: 'userAdd',
  contacts: 'user',
  'invites-entry': 'link',
  notifications: 'bell',
  calls: 'phone',
  events: 'calendar',
  admin: 'shield',
};

export interface MenuCounts {
  isAdmin: boolean;
  unreadNotifications: number;
  /** Friend requests that wait for an answer. */
  friendRequests: number;
}

/** The pages in the main menu, each with how much waits there. */
export function menuPages(navItems: readonly NavItem[], { isAdmin, unreadNotifications, friendRequests }: MenuCounts) {
  const counts: Record<string, number> = { notifications: unreadNotifications, friends: friendRequests };
  return navItems
    .filter(
      (item) =>
        NAV_ICONS[item.id] &&
        (item.id !== 'contacts' || isFlagOn('FEATURE_CONTACTS')) &&
        (item.id !== 'friends' || isFlagOn('FEATURE_FRIENDS')) &&
        (!item.requiresAdmin || isAdmin),
    )
    .map((item) => ({
      id: item.id,
      path: item.path,
      label: item.id === 'admin' ? 'Admin portal' : item.label,
      icon: NAV_ICONS[item.id]!,
      count: counts[item.id] ?? 0,
    }));
}
