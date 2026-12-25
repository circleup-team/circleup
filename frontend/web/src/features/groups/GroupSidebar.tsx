import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { MainMenu, SettingsModal, type GroupSort, type NavItem } from '../../components/layout/index.ts';
import { Avatar, Button, Icon, PopupMenu } from '../../components/ui/index.ts';
import { useAuth } from '../../shared/auth/index.ts';
import { isFlagOn } from '../../shared/flags/index.ts';
import { formatUnreadBadge } from '../chat/chatLogic.ts';
import { useNotifications } from '../notifications/notificationsContext.ts';
import { GroupFormModal } from './GroupFormModal.tsx';
import { onGroupListEvent } from './groupListEvents.ts';
import { activityTime, formatListTime, previewText, sortByActivity } from './groupPreviews.ts';
import { createGroupsClient } from './groupsClient.ts';
import { groupSettingsMenu, splitArchived, totalUnread, type GroupSettingsChange } from './groupSettings.ts';
import type { GroupDto } from './types.ts';
import { useGroupPreviews } from './useGroupPreviews.ts';
import { useGroupSettings } from './useGroupSettings.ts';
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
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [rowMenu, setRowMenu] = useState<{ groupId: string; x: number; y: number } | null>(null);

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
  const { settings, change: changeSettings } = useGroupSettings(client);
  const { listed, archived } = splitArchived(rows, settings);
  const searching = Boolean(search.trim());
  // Unarchiving the last one leads back to the list.
  const inArchive = archiveOpen && !searching && archived.length > 0;
  const shown = searching ? rows : inArchive ? archived : listed;
  const archivedUnread = formatUnreadBadge(totalUnread(archived, previews));

  function changeGroup(groupId: string, change: GroupSettingsChange) {
    setError(null);
    changeSettings(groupId, change).catch((err) => setError(formatApiErrorMessage(err, 'Could not change this group.')));
  }

  function renderRow(group: GroupDto) {
    const preview = previews[group.id];
    const active = group.id === activeId;
    const badge = formatUnreadBadge(preview?.unread ?? 0);
    const muted = settings.get(group.id)?.muted ?? false;
    return (
      <li key={group.id}>
        <button
          type="button"
          className={['cu-side-row', active ? 'cu-side-row-active' : ''].filter(Boolean).join(' ')}
          aria-current={active ? 'page' : undefined}
          onClick={() => onNavigate(`/groups/${encodeURIComponent(group.id)}/chat`)}
          onContextMenu={(event) => {
            if (!isFlagOn('FEATURE_GROUP_MUTE_ARCHIVE')) return;
            event.preventDefault();
            // The menu key opens it on the row; a mouse or a long press where it is.
            const box = event.currentTarget.getBoundingClientRect();
            setRowMenu({
              groupId: group.id,
              x: Math.max(8, Math.min(event.clientX || box.left + 40, window.innerWidth - 208)),
              y: Math.max(8, Math.min(event.clientY || box.top + 30, window.innerHeight - 108)),
            });
          }}
        >
          <Avatar id={group.id} name={group.name} size={50} />
          <span className="cu-side-row-text">
            <span className="cu-side-row-line">
              <span className="cu-side-row-name">
                {group.name}
                {muted && (
                  <>
                    <Icon name="bellOff" size={15} />
                    <span className="cu-sr-only"> muted</span>
                  </>
                )}
              </span>
              <time dateTime={activityTime(group, preview)}>{formatListTime(activityTime(group, preview))}</time>
            </span>
            <span className="cu-side-row-line">
              <span className="cu-side-row-last">{previewText(preview, user?.id)}</span>
              {badge && (
                <span className={muted ? 'cu-count cu-count-muted' : 'cu-count'}>
                  {badge}
                  <span className="cu-sr-only"> unread</span>
                </span>
              )}
            </span>
          </span>
        </button>
      </li>
    );
  }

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
        {inArchive && (
          <button type="button" className="cu-side-row cu-side-back" onClick={() => setArchiveOpen(false)}>
            <Icon name="back" />
            <span className="cu-side-row-name">Archived</span>
          </button>
        )}
        <ul>
          {!searching && !inArchive && archived.length > 0 && (
            <li>
              <button type="button" className="cu-side-row" onClick={() => setArchiveOpen(true)}>
                <span className="cu-side-archive-icon">
                  <Icon name="archive" size={24} />
                </span>
                <span className="cu-side-row-text">
                  <span className="cu-side-row-line">
                    <span className="cu-side-row-name">Archived</span>
                  </span>
                  <span className="cu-side-row-line">
                    <span className="cu-side-row-last">{archived.map((group) => group.name).join(', ')}</span>
                    {archivedUnread && (
                      <span className="cu-count cu-count-muted">
                        {archivedUnread}
                        <span className="cu-sr-only"> unread</span>
                      </span>
                    )}
                  </span>
                </span>
              </button>
            </li>
          )}
          {shown.map(renderRow)}
        </ul>
        {hasMore && (
          <div className="cu-side-note">
            <Button variant="ghost" size="sm" onClick={() => setPages((n) => n + 1)}>
              Show more groups
            </Button>
          </div>
        )}
      </nav>

      {rowMenu && (
        <PopupMenu
          label="Group"
          className="cu-side-row-menu"
          style={{ left: rowMenu.x, top: rowMenu.y }}
          items={groupSettingsMenu(settings.get(rowMenu.groupId), (change) => changeGroup(rowMenu.groupId, change))}
          onClose={() => setRowMenu(null)}
        />
      )}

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
