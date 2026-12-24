import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { MainMenu, SettingsModal, type GroupSort, type NavItem } from '../../components/layout/index.ts';
import { Avatar, Button, Icon } from '../../components/ui/index.ts';
import { useAuth } from '../../shared/auth/index.ts';
import { formatUnreadBadge } from '../chat/chatLogic.ts';
import { useNotifications } from '../notifications/notificationsContext.ts';
import { GroupFormModal } from './GroupFormModal.tsx';
import { onGroupListEvent } from './groupListEvents.ts';
import { activityTime, formatListTime, previewText, sortByActivity } from './groupPreviews.ts';
import { createGroupsClient } from './groupsClient.ts';
import type { GroupDto } from './types.ts';
import { useGroupPreviews } from './useGroupPreviews.ts';
import { formatApiErrorMessage } from './validation.ts';
import './groupSidebar.css';

const PAGE_SIZE = 50;

export interface GroupSidebarProps {
  currentPath: string;
  navItems: readonly NavItem[];
  onNavigate: (path: string) => void;
  /** Shown at the end of the top row (the notification bell). */
  actions?: ReactNode;
}

/** The left panel: menu button, search box and the list of groups. */
export function GroupSidebar({ currentPath, navItems, onNavigate, actions }: GroupSidebarProps) {
  const { authorizedFetch, apiBaseUrl, user } = useAuth();
  const client = useMemo(() => createGroupsClient(authorizedFetch, apiBaseUrl), [authorizedFetch, apiBaseUrl]);
  const { notifications, unreadCount } = useNotifications();
  const newestNotification = notifications[0]?.id;

  const [groups, setGroups] = useState<GroupDto[] | null>(null);
  const [pages, setPages] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState<GroupSort>('recent');
  const [reloadNonce, setReloadNonce] = useState(0);
  const [createOpen, setCreateOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);

  useEffect(() => {
    let cancelled = false;
    Promise.all(
      Array.from({ length: pages }, (_, page) =>
        client.listGroups({
          page,
          size: PAGE_SIZE,
          sortBy: sort === 'recent' ? 'updatedAt' : sort,
          sortDir: sort === 'name' ? 'asc' : 'desc',
          search,
        }),
      ),
    )
      .then((results) => {
        if (cancelled) return;
        // A group that moved between two pages while they loaded is listed once.
        setGroups([...new Map(results.flatMap((page) => page.content).map((group) => [group.id, group])).values()]);
        setHasMore(!results[results.length - 1]!.last);
        setError(null);
      })
      .catch((err) => {
        if (!cancelled) setError(formatApiErrorMessage(err, 'Could not load your groups.'));
      });
    return () => {
      cancelled = true;
    };
    // A new notification can be an invite accepted or a group changed.
  }, [client, pages, search, sort, reloadNonce, newestNotification]);

  useEffect(
    () =>
      onGroupListEvent((event) => {
        if (event.type === 'groups-changed') setReloadNonce((n) => n + 1);
      }),
    [],
  );

  const activeId = /^\/groups\/([^/]+)/.exec(currentPath)?.[1];
  const groupIds = useMemo(() => (groups ?? []).map((group) => group.id), [groups]);
  const previews = useGroupPreviews(groupIds, newestNotification);
  const rows = sort === 'recent' ? sortByActivity(groups ?? [], previews) : (groups ?? []);

  return (
    <>
      <div className="cu-side-top">
        <MainMenu
          navItems={navItems}
          unreadNotifications={unreadCount}
          onNavigate={onNavigate}
          onNewGroup={() => setCreateOpen(true)}
          onOpenSettings={() => setSettingsOpen(true)}
        />
        <label className="cu-side-search">
          <Icon name="search" size={18} />
          <span className="cu-sr-only">Search groups</span>
          <input
            type="search"
            placeholder="Search"
            value={search}
            onChange={(event) => {
              setPages(1);
              setSearch(event.target.value);
            }}
          />
        </label>
        {actions}
      </div>

      <nav className="cu-side-list" aria-label="Your groups" aria-busy={groups === null && !error}>
        {error && (
          <div className="cu-side-note" role="alert">
            <p>{error}</p>
            <Button variant="secondary" size="sm" onClick={() => setReloadNonce((n) => n + 1)}>
              Retry
            </Button>
          </div>
        )}
        {groups === null && !error && <p className="cu-side-note">Loading groups…</p>}
        {groups?.length === 0 && !error && (
          <div className="cu-side-note">
            <p>
              {search.trim()
                ? `No groups matched "${search.trim()}".`
                : 'No groups yet. Create your first group or accept an invite from a friend.'}
            </p>
            {search.trim() ? (
              <Button variant="secondary" size="sm" onClick={() => setSearch('')}>
                Clear search
              </Button>
            ) : (
              <>
                <Button size="sm" onClick={() => setCreateOpen(true)}>
                  New group
                </Button>{' '}
                <Button variant="secondary" size="sm" onClick={() => onNavigate('/invites')}>
                  Join via invite
                </Button>
              </>
            )}
          </div>
        )}
        <ul>
          {rows.map((group) => {
            const preview = previews[group.id];
            const active = group.id === activeId;
            const badge = formatUnreadBadge(preview?.unread ?? 0);
            return (
              <li key={group.id}>
                <button
                  type="button"
                  className={['cu-side-row', active ? 'cu-side-row-active' : ''].filter(Boolean).join(' ')}
                  aria-current={active ? 'page' : undefined}
                  onClick={() => onNavigate(`/groups/${encodeURIComponent(group.id)}/chat`)}
                >
                  <Avatar id={group.id} name={group.name} size={50} />
                  <span className="cu-side-row-text">
                    <span className="cu-side-row-line">
                      <span className="cu-side-row-name">{group.name}</span>
                      <time dateTime={activityTime(group, preview)}>{formatListTime(activityTime(group, preview))}</time>
                    </span>
                    <span className="cu-side-row-line">
                      <span className="cu-side-row-last">{previewText(preview, user?.id)}</span>
                      {badge && (
                        <span className="cu-count">
                          {badge}
                          <span className="cu-sr-only"> unread</span>
                        </span>
                      )}
                    </span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
        {hasMore && (
          <div className="cu-side-note">
            <Button variant="ghost" size="sm" onClick={() => setPages((n) => n + 1)}>
              Show more groups
            </Button>
          </div>
        )}
      </nav>

      <GroupFormModal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        client={client}
        mode="create"
        onSaved={(created) => {
          setReloadNonce((n) => n + 1);
          onNavigate(`/groups/${encodeURIComponent(created.id)}/chat`);
        }}
      />
      <SettingsModal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        sort={sort}
        onSortChange={(next) => {
          setPages(1);
          setSort(next);
        }}
        onNavigate={onNavigate}
      />
    </>
  );
}
