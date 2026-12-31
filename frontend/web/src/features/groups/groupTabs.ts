/** What of a group is open; each has a path of its own. */
export type GroupTabId = 'overview' | 'chat' | 'info' | 'events' | 'expenses' | 'payments' | 'map' | 'invites' | 'settings' | 'permissions';

export function groupTabPath(groupId: string, tab: GroupTabId): string {
  const path = `/groups/${encodeURIComponent(groupId)}`;
  return tab === 'overview' ? path : `${path}/${tab}`;
}
