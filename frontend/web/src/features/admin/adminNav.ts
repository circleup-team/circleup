import type { AdminSectionId } from './types.ts';

export interface AdminNavItem {
  id: AdminSectionId;
  label: string;
  path: string;
}

export const ADMIN_NAV_ITEMS: readonly AdminNavItem[] = [
  { id: 'users', label: 'Users', path: '/admin/users' },
  { id: 'auth-rules', label: 'Auth Rules', path: '/admin/auth-rules' },
  { id: 'location-rules', label: 'Location Rules', path: '/admin/location-rules' },
  { id: 'groups', label: 'Groups', path: '/admin/groups' },
  { id: 'reports', label: 'Reports Queue', path: '/admin/reports' },
  { id: 'rules', label: 'Group Rules', path: '/admin/rules' },
  { id: 'call-rules', label: 'Call Rules', path: '/admin/call-rules' },
  { id: 'chat-rules', label: 'Chat Rules', path: '/admin/chat-rules' },
  { id: 'event-rules', label: 'Event Rules', path: '/admin/event-rules' },
  { id: 'expense-rules', label: 'Expense Rules', path: '/admin/expense-rules' },
  { id: 'payment-rules', label: 'Payment Rules', path: '/admin/payment-rules' },
  { id: 'media-rules', label: 'Media Rules', path: '/admin/media-rules' },
  { id: 'calls', label: 'Active Calls', path: '/admin/calls' },
];

/** The section whose path is {@code currentPath} or a parent of it; Groups for anything else. */
export function resolveSectionFromPath(currentPath: string): AdminSectionId {
  const path = currentPath.replace(/\/+$/, '');
  const match = ADMIN_NAV_ITEMS.find(
    (item) => path === item.path || path.startsWith(`${item.path}/`),
  );
  return match?.id ?? 'groups';
}
