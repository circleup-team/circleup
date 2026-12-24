export type GroupTabId = 'overview' | 'chat' | 'events' | 'expenses' | 'payments' | 'map' | 'members' | 'invites';

/**
 * The tab to show once the route's tab changed while the group page stayed open. Only Chat has a
 * route of its own, so arriving at {@code /groups/:groupId} closes Chat but keeps any other tab.
 */
export function tabAfterRouteChange(routeTab: GroupTabId, activeTab: GroupTabId): GroupTabId {
  return routeTab === 'chat' || activeTab === 'chat' ? routeTab : activeTab;
}
