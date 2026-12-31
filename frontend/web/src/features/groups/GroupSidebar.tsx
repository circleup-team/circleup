import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { MainMenu, type NavItem } from '../../components/layout/index.ts';
import { BrandLogo, Button, Icon, PopupMenu, type MenuItem } from '../../components/ui/index.ts';
import { useAuth } from '../../shared/auth/index.ts';
import { isFlagOn } from '../../shared/flags/index.ts';
import { GroupAvatar, UserAvatar } from '../../shared/photos/index.ts';
import { createChatClient } from '../chat/chatClient.ts';
import { groupSort, timeFormat, usePreference } from '../../shared/preferences/index.ts';
import { formatUnreadBadge, sidebarTypingLabel } from '../chat/chatLogic.ts';
import { PeoplePicture } from '../contacts/PeoplePicture.tsx';
import { NewDirectChatModal } from '../chat/NewDirectChatModal.tsx';
import type { DirectChatDto } from '../chat/types.ts';
import { useFriends } from '../friends/friendsContext.ts';
import { useNotifications } from '../notifications/notificationsContext.ts';
import { GroupFormModal } from './GroupFormModal.tsx';
import { onGroupListEvent } from './groupListEvents.ts';
import { formatListTime, previewText } from './groupPreviews.ts';
import { createGroupsClient } from './groupsClient.ts';
import { groupSettingsMenu, totalUnread, type GroupSettingsChange } from './groupSettings.ts';
import { buildUnifiedSidebarItems, rowActivityTime, type SidebarConversationItem } from './sidebarItems.ts';
import type { ContactDto, GroupDto } from './types.ts';
import { useGroupPreviews } from './useGroupPreviews.ts';
import { useGroupSettings } from './useGroupSettings.ts';
import { useSidebarTyping } from './useSidebarTyping.ts';
import { useMessageSound } from './useMessageSound.ts';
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

/** The left panel: menu button, search box and the list of groups and direct chats. */
export function GroupSidebar({ currentPath, navItems, onNavigate, actions }: GroupSidebarProps) {
  const { authorizedFetch, apiBaseUrl, user } = useAuth();
  const client = useMemo(() => createGroupsClient(authorizedFetch, apiBaseUrl), [authorizedFetch, apiBaseUrl]);
  const chatClient = useMemo(() => createChatClient(authorizedFetch, apiBaseUrl), [authorizedFetch, apiBaseUrl]);
  const { notifications, unreadCount } = useNotifications();
  const { incomingCount } = useFriends();
  const newestNotification = notifications[0]?.id;
  const directChatEnabled = isFlagOn('FEATURE_DIRECT_CHAT');

  const [groups, setGroups] = useState<GroupDto[] | null>(null);
  const [directChats, setDirectChats] = useState<DirectChatDto[]>([]);
  const [contacts, setContacts] = useState<ContactDto[]>([]);
  const [pages, setPages] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const sort = usePreference(groupSort);
  usePreference(timeFormat); // The times in the list follow the setting at once.
  const [reloadNonce, setReloadNonce] = useState(0);
  const [createOpen, setCreateOpen] = useState(false);
  const [newChatOpen, setNewChatOpen] = useState(false);
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [rowMenu, setRowMenu] = useState<{ groupId: string; direct: boolean; x: number; y: number } | null>(null);

  useEffect(() => {
    let cancelled = false;
    const groupsPromise = Promise.all(
      Array.from({ length: pages }, (_, page) =>
        client.listGroups({
          page,
          size: PAGE_SIZE,
          sortBy: sort === 'recent' ? 'updatedAt' : sort,
          sortDir: sort === 'name' ? 'asc' : 'desc',
          search,
        }),
      ),
    );
    const directsPromise = directChatEnabled
      ? chatClient.listDirectChats().catch(() => [] as DirectChatDto[])
      : Promise.resolve([] as DirectChatDto[]);
    const contactsPromise = directChatEnabled
      ? directsPromise
          .then((directs) => client.listContacts(directs.map((chat) => chat.peerUserId)))
          .catch(() => [] as ContactDto[])
      : Promise.resolve([] as ContactDto[]);

    Promise.all([groupsPromise, directsPromise, contactsPromise])
      .then(([results, loadedDirects, loadedContacts]) => {
        if (cancelled) return;
        // A group that moved between two pages while they loaded is listed once.
        setGroups([...new Map(results.flatMap((page) => page.content).map((group) => [group.id, group])).values()]);
        setHasMore(!results[results.length - 1]!.last);
        setDirectChats(loadedDirects);
        setContacts(loadedContacts);
        setError(null);
      })
      .catch((err) => {
        if (!cancelled) setError(formatApiErrorMessage(err, 'Could not load your groups.'));
      });
    return () => {
      cancelled = true;
    };
    // A new notification can be an invite accepted or a group changed.
  }, [client, chatClient, directChatEnabled, pages, search, sort, reloadNonce, newestNotification]);

  useEffect(
    () =>
      onGroupListEvent((event) => {
        if (event.type === 'groups-changed') setReloadNonce((n) => n + 1);
      }),
    [],
  );

  const activeGroupId = /^\/groups\/([^/]+)/.exec(currentPath)?.[1];
  const activeDirectId = /^\/chats\/([^/]+)/.exec(currentPath)?.[1];
  const contactsById = useMemo(
    () => new Map(contacts.map((contact) => [contact.userId, contact])),
    [contacts],
  );
  const previewIds = useMemo(
    () => [...(groups ?? []).map((group) => group.id), ...directChats.map((chat) => chat.conversationId)],
    [groups, directChats],
  );
  const previews = useGroupPreviews(previewIds, newestNotification);
  const sidebarTyping = useSidebarTyping(previewIds, contactsById, user?.id);
  const { settings, change: changeSettings } = useGroupSettings(client);
  const allRows = useMemo(
    () => buildUnifiedSidebarItems(groups ?? [], directChats, contactsById, previews, sort, search),
    [groups, directChats, contactsById, previews, sort, search],
  );
  const listed = allRows.filter((row) => !(row.kind === 'group' && settings.get(row.id)?.archived));
  const archived = allRows
    .filter(
      (row): row is Extract<SidebarConversationItem, { kind: 'group' }> =>
        row.kind === 'group' && Boolean(settings.get(row.id)?.archived),
    )
    .map((row) => row.group);
  const mutedDirectIds = useMemo(
    () => new Set(directChats.filter((chat) => chat.muted).map((chat) => chat.conversationId)),
    [directChats],
  );
  useMessageSound(previews, settings, user?.id, activeGroupId ?? activeDirectId, mutedDirectIds);
  const searching = Boolean(search.trim());
  // Unarchiving the last one leads back to the list.
  const inArchive = archiveOpen && !searching && archived.length > 0;
  const archivedRows: SidebarConversationItem[] = archived.map((group) => ({
    kind: 'group',
    id: group.id,
    name: group.name,
    createdAt: group.createdAt,
    updatedAt: group.updatedAt,
    group,
  }));
  const shown = searching ? allRows : inArchive ? archivedRows : listed;
  const archivedUnread = formatUnreadBadge(totalUnread(archived, previews));

  function changeGroup(groupId: string, change: GroupSettingsChange) {
    setError(null);
    changeSettings(groupId, change).catch((err) => setError(formatApiErrorMessage(err, 'Could not change this group.')));
  }

  /** The menu of a row: what can be changed about a group, or the notifications of a personal chat. */
  function rowMenuItems({ groupId, direct }: { groupId: string; direct: boolean }): MenuItem[] {
    if (!direct) return groupSettingsMenu(settings.get(groupId), (change) => changeGroup(groupId, change));
    const muted = mutedDirectIds.has(groupId);
    return [
      {
        id: 'mute',
        label: muted ? 'Unmute' : 'Mute',
        icon: muted ? 'bell' : 'bellOff',
        onSelect: () => {
          setError(null);
          chatClient
            .setDirectChatMuted(groupId, !muted)
            .then((changed) =>
              setDirectChats((chats) =>
                chats.map((chat) => (chat.conversationId === changed.conversationId ? changed : chat)),
              ),
            )
            .catch((err) => setError(formatApiErrorMessage(err, 'Could not change this chat.')));
        },
      },
    ];
  }

  function renderRow(item: SidebarConversationItem) {
    const preview = previews[item.id];
    const isDirect = item.kind === 'direct';
    const active = isDirect ? item.id === activeDirectId : item.id === activeGroupId;
    const badge = formatUnreadBadge(preview?.unread ?? 0);
    const muted = isDirect ? mutedDirectIds.has(item.id) : (settings.get(item.id)?.muted ?? false);
    return (
      <li key={item.id}>
        <button
          type="button"
          className={['cu-side-row', active ? 'cu-side-row-active' : ''].filter(Boolean).join(' ')}
          aria-current={active ? 'page' : undefined}
          onClick={() =>
            onNavigate(
              isDirect
                ? `/chats/${encodeURIComponent(item.id)}`
                : `/groups/${encodeURIComponent(item.id)}/chat`,
            )
          }
          onContextMenu={
            !isFlagOn(isDirect ? 'FEATURE_DIRECT_CHAT_MUTE' : 'FEATURE_GROUP_MUTE_ARCHIVE')
              ? undefined
              : (event) => {
                  event.preventDefault();
                  // The menu key opens it on the row; a mouse or a long press where it is.
                  const box = event.currentTarget.getBoundingClientRect();
                  setRowMenu({
                    groupId: item.id,
                    direct: isDirect,
                    x: Math.max(8, Math.min(event.clientX || box.left + 40, window.innerWidth - 208)),
                    y: Math.max(8, Math.min(event.clientY || box.top + 30, window.innerHeight - 108)),
                  });
                }
          }
        >
          {isDirect ? (
            <UserAvatar id={item.peerUserId} name={item.name} size={50} />
          ) : (
            <GroupAvatar id={item.id} name={item.name} avatarUrl={item.group.avatarUrl} size={50} />
          )}
          <span className="cu-side-row-text">
            <span className="cu-side-row-line">
              <span className="cu-side-row-name">
                {item.name}
                {muted && (
                  <>
                    <Icon name="bellOff" size={15} />
                    <span className="cu-sr-only"> muted</span>
                  </>
                )}
              </span>
              <time dateTime={rowActivityTime(item, previews)}>{formatListTime(rowActivityTime(item, previews))}</time>
            </span>
            <span className="cu-side-row-line">
              {(() => {
                const rowTypers = sidebarTyping.get(item.id);
                const typingText = rowTypers ? sidebarTypingLabel(item.kind, rowTypers) : null;
                if (!typingText) {
                  return <span className="cu-side-row-last">{previewText(preview, user?.id)}</span>;
                }
                const allRecording = rowTypers!.every((entry) => entry.activity === 'recording');
                return (
                  <span className="cu-side-row-last cu-side-row-typing">
                    {allRecording ? (
                      <span className="cu-recording-dot" aria-hidden="true" />
                    ) : (
                      <span className="cu-typing-inline-dots" aria-hidden="true">
                        <i />
                        <i />
                        <i />
                      </span>
                    )}
                    <span className="cu-side-row-typing-text">{typingText}</span>
                  </span>
                );
              })()}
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
          friendRequests={incomingCount}
          onNavigate={onNavigate}
          onNewGroup={() => setCreateOpen(true)}
          onNewChat={directChatEnabled ? () => setNewChatOpen(true) : undefined}
        />
        <BrandLogo size={30} />
        <label className="cu-side-search">
          <Icon name="search" size={18} />
          <span className="cu-sr-only">Search groups and chats</span>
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
        {directChatEnabled && (
          <button
            type="button"
            className="cu-icon-btn"
            aria-label="New chat"
            title="New chat"
            onClick={() => setNewChatOpen(true)}
          >
            <Icon name="edit" size={20} />
          </button>
        )}
        {actions}
      </div>

      <nav className="cu-side-list" aria-label="Your chats" aria-busy={groups === null && !error}>
        {error && (
          <div className="cu-side-note" role="alert">
            <p>{error}</p>
            <Button variant="secondary" size="sm" onClick={() => setReloadNonce((n) => n + 1)}>
              Retry
            </Button>
          </div>
        )}
        {groups === null && !error && <p className="cu-side-note">Loading chats…</p>}
        {groups !== null && allRows.length === 0 && !error && (
          <div className="cu-side-note">
            {!search.trim() && (
              <div className="cu-side-new-user">
                <PeoplePicture />
                {isFlagOn('FEATURE_FRIENDS') && (
                  <Button fullWidth onClick={() => onNavigate('/explore')}>
                    Find your friends
                  </Button>
                )}
              </div>
            )}
            <p>
              {search.trim()
                ? `No groups or chats matched "${search.trim()}".`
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
          label="Chat"
          className="cu-side-row-menu"
          style={{ left: rowMenu.x, top: rowMenu.y }}
          items={rowMenuItems(rowMenu)}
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
      <NewDirectChatModal
        open={newChatOpen}
        onClose={() => setNewChatOpen(false)}
        onNavigate={onNavigate}
      />
    </>
  );
}
