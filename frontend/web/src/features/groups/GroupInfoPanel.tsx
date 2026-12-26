import { useState, type ReactNode, type UIEvent } from 'react';
import { Avatar, Icon, PopupMenu, Tabs, type IconName, type MenuItem } from '../../components/ui/index.ts';
import { UserAvatar } from '../../shared/photos/index.ts';
import { ProfileTiles, type ProfileTile } from '../blocks/ProfileTiles.tsx';
import { membersLabel, presenceLabel, type GroupPresence } from '../chat/presence.ts';
import { SHARED_TABS, SharedList } from '../chat/SharedMedia.tsx';
import type { SharedKind } from '../chat/types.ts';
import { listMembers } from './groupMembers.ts';
import { groupSettingsMenu, type GroupSettingsChange } from './groupSettings.ts';
import type { GroupTabId } from './groupTabs.ts';
import type { GroupDto, GroupMemberDto, GroupSettingsDto } from './types.ts';

export interface GroupInfoPanelProps {
  group: GroupDto;
  members: readonly GroupMemberDto[];
  memberName: (member: GroupMemberDto) => string;
  currentUserId?: string;
  isOwner: boolean;
  /** Owners and admins: may invite and remove people. */
  canManage: boolean;
  pendingInvites: number;
  /** Who is online and when the others were last seen. */
  presence?: GroupPresence;
  /** What went wrong with the last action. */
  problem?: ReactNode;
  /** Back to the chat. */
  onClose: () => void;
  /** Back to the chat, with its search open. */
  onSearch: () => void;
  onOpenSection: (tab: GroupTabId) => void;
  onOpenPhotos: () => void;
  onEdit: () => void;
  onInvite: () => void;
  onLeave: () => void;
  onDelete: () => void;
  onSelectMember: (member: GroupMemberDto) => void;
  onMakeOwner: (userId: string) => void;
  onRemoveMember: (userId: string) => void;
  settings?: GroupSettingsDto;
  /** Offers Mute and Archive. */
  onChangeSettings?: (change: GroupSettingsChange) => void;
  /** Offers the photos, files and links of the chat. */
  showShared?: boolean;
}

type InfoTab = 'MEMBERS' | SharedKind;

const ROLE_LABELS = { OWNER: 'Owner', ADMIN: 'Admin', MEMBER: '' } as const;
/** Height of the bar the name turns into, and of the photo above it; the same as in groupPage.css. */
const BAR_HEIGHT = 56;
const PHOTO_HEIGHT = 148;

/** The page of a group, in the place of its chat: what can be done, its members and what was shared. */
export function GroupInfoPanel({
  group,
  members,
  memberName,
  currentUserId,
  isOwner,
  canManage,
  pendingInvites,
  presence = new Map(),
  problem,
  onClose,
  onSearch,
  onOpenSection,
  onOpenPhotos,
  onEdit,
  onInvite,
  onLeave,
  onDelete,
  onSelectMember,
  onMakeOwner,
  onRemoveMember,
  settings,
  onChangeSettings,
  showShared = false,
}: GroupInfoPanelProps) {
  const [tab, setTab] = useState<InfoTab>('MEMBERS');
  /** Null while the search is closed. */
  const [search, setSearch] = useState<string | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [memberMenu, setMemberMenu] = useState<string | null>(null);
  const [small, setSmall] = useState(false);
  const [tabsStuck, setTabsStuck] = useState(false);

  function handleScroll({ currentTarget }: UIEvent<HTMLDivElement>) {
    setSmall(currentTarget.scrollTop >= PHOTO_HEIGHT);
    const tabs = currentTarget.querySelector<HTMLElement>('.cu-info-tabs');
    setTabsStuck(Boolean(tabs && tabs.getBoundingClientRect().top - currentTarget.getBoundingClientRect().top <= BAR_HEIGHT + 1));
  }

  const [mute, archive] = onChangeSettings ? groupSettingsMenu(settings, onChangeSettings) : [];
  const muted = settings?.muted ?? false;

  const menu: MenuItem[] = [
    ...(canManage
      ? [
          {
            id: 'invites',
            label: 'Invites',
            icon: 'link' as const,
            badge: pendingInvites > 0 ? <span className="cu-count">{pendingInvites}</span> : undefined,
            onSelect: () => onOpenSection('invites'),
          },
        ]
      : []),
    ...(isOwner ? [{ id: 'edit', label: 'Edit group', icon: 'edit' as const, onSelect: onEdit }] : []),
    ...(archive ? [archive] : []),
    ...(isOwner
      ? [{ id: 'delete', label: 'Delete group', icon: 'trash' as const, danger: true, divider: true, onSelect: onDelete }]
      : []),
  ];

  const tiles: ProfileTile[] = [
    { id: 'chat', icon: 'chat', label: 'Open Group', onSelect: onClose },
    { id: 'search', icon: 'search', label: 'Search', title: 'Search messages', onSelect: onSearch },
    { id: 'leave', icon: 'leave', label: 'Leave', title: 'Leave group', onSelect: onLeave },
    ...(mute
      ? [
          {
            id: 'mute',
            icon: muted ? ('bellOff' as const) : ('bell' as const),
            label: mute.label,
            title: muted ? 'Turn notifications on' : 'Turn notifications off',
            onSelect: () => mute.onSelect?.(),
          },
        ]
      : []),
    ...(menu.length > 0
      ? [
          {
            id: 'more',
            icon: 'more' as const,
            label: 'More',
            title: 'More actions',
            expanded: menuOpen,
            onSelect: () => setMenuOpen(!menuOpen),
          },
        ]
      : []),
  ];

  const sections: [IconName, string, () => void][] = [
    ['image', 'Photos', onOpenPhotos],
    ['receipt', 'Expenses', () => onOpenSection('expenses')],
    ['card', 'Payments', () => onOpenSection('payments')],
    ['calendar', 'Events', () => onOpenSection('events')],
    ['pin', 'Map', () => onOpenSection('map')],
  ];

  const tabs: { id: InfoTab; label: string }[] = [
    { id: 'MEMBERS', label: 'Members' },
    ...(showShared ? SHARED_TABS.map(({ id, label }) => ({ id, label })) : []),
  ];

  const owner = members.find((member) => member.userId === group.ownerId);
  const query = search ?? '';
  const shown = listMembers(members, memberName, presence, query);

  function manageMenu(member: GroupMemberDto): MenuItem[] {
    if (member.userId === group.ownerId || member.userId === currentUserId) return [];
    return [
      ...(isOwner
        ? [{ id: 'owner', label: 'Make owner', icon: 'shield' as const, onSelect: () => onMakeOwner(member.userId) }]
        : []),
      ...(canManage
        ? [
            {
              id: 'remove',
              label: 'Remove from group',
              icon: 'trash' as const,
              danger: true,
              onSelect: () => onRemoveMember(member.userId),
            },
          ]
        : []),
    ];
  }

  return (
    <section className="cu-info" aria-label="Group info">
      <button type="button" className="cu-icon-btn cu-info-back" aria-label="Back to chat" autoFocus onClick={onClose}>
        <Icon name="back" />
      </button>
      <div className="cu-info-scroll" onScroll={handleScroll}>
        <div className="cu-info-photo">
          <Avatar id={group.id} name={group.name} size={112} />
        </div>
        <div className={small ? 'cu-info-name cu-info-name-small' : 'cu-info-name'}>
          <h1 title={group.name}>{group.name}</h1>
          <p>{membersLabel(group.memberCount, presence)}</p>
        </div>
        <div className="cu-info-actions">
          <ProfileTiles tiles={tiles} />
          {menuOpen && (
            <PopupMenu label="More" className="cu-info-menu" items={menu} onClose={() => setMenuOpen(false)} />
          )}
        </div>

        <div className="cu-info-cards">
          {problem}
          {group.description?.trim() && (
            <div className="cu-info-row">
              <Icon name="info" />
              <span className="cu-info-text">
                <span className="cu-info-desc">{group.description.trim()}</span>
                <small>Description</small>
              </span>
            </div>
          )}
          <div className="cu-info-row">
            <Icon name="calendar" />
            <span className="cu-info-text">
              <span>{new Date(group.createdAt).toLocaleDateString(undefined, { dateStyle: 'long' })}</span>
              <small>Created{owner && ` · Owner: ${memberName(owner)}`}</small>
            </span>
          </div>
          <nav className="cu-info-sections" aria-label="Parts of this group">
            {sections.map(([icon, label, onSelect]) => (
              <button key={label} type="button" onClick={onSelect}>
                <Icon name={icon} />
                <span>{label}</span>
              </button>
            ))}
          </nav>
        </div>

        <div className={tabsStuck ? 'cu-info-tabs cu-info-tabs-stuck' : 'cu-info-tabs'}>
          <div className="cu-info-pill">
            {search === null ? (
              <Tabs items={tabs} value={tab} onChange={setTab} ariaLabel="Members and what was shared" />
            ) : (
              <input
                type="search"
                autoFocus
                aria-label={tab === 'MEMBERS' ? 'Search members' : 'Search what was shared'}
                placeholder={`Search ${tabs.find(({ id }) => id === tab)!.label.toLowerCase()}`}
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                onKeyDown={(event) => event.key === 'Escape' && setSearch(null)}
              />
            )}
            <button
              type="button"
              className="cu-icon-btn"
              aria-label={search === null ? 'Search in this list' : 'Close search'}
              onClick={() => setSearch(search === null ? '' : null)}
            >
              <Icon name={search === null ? 'search' : 'close'} size={20} />
            </button>
          </div>
        </div>

        <div className="cu-info-list">
          {tab === 'MEMBERS' ? (
            <ul aria-label="Members">
              {canManage && !query && (
                <li className="cu-info-row">
                  <button type="button" className="cu-info-member-btn" onClick={onInvite}>
                    <span className="cu-info-add">
                      <Icon name="userAdd" />
                    </span>
                    <span className="cu-info-member-name">Add Members</span>
                  </button>
                </li>
              )}
              {shown.map((member) => {
                const manage = manageMenu(member);
                const open = memberMenu === member.userId;
                return (
                  <li key={member.userId} className="cu-info-row">
                    <button type="button" className="cu-info-member-btn" onClick={() => onSelectMember(member)}>
                      <UserAvatar
                        id={member.userId}
                        name={memberName(member)}
                        size={42}
                        online={presence.get(member.userId)?.online}
                      />
                      <span className="cu-info-member-name">
                        {memberName(member)}
                        <span className="cu-member-seen">{presenceLabel(presence.get(member.userId))}</span>
                      </span>
                      {ROLE_LABELS[member.role] && (
                        <small className={`cu-info-role cu-info-role-${member.role.toLowerCase()}`}>
                          {ROLE_LABELS[member.role]}
                        </small>
                      )}
                    </button>
                    {manage.length > 0 && (
                      <button
                        type="button"
                        className="cu-icon-btn"
                        aria-label={`Manage ${memberName(member)}`}
                        aria-haspopup="menu"
                        aria-expanded={open}
                        onClick={() => setMemberMenu(open ? null : member.userId)}
                      >
                        <Icon name="more" size={20} />
                      </button>
                    )}
                    {open && (
                      <PopupMenu
                        label={`Manage ${memberName(member)}`}
                        className="cu-info-menu"
                        items={manage}
                        onClose={() => setMemberMenu(null)}
                      />
                    )}
                  </li>
                );
              })}
              {shown.length === 0 && <li className="cu-shared-note">Nobody matched “{query}”.</li>}
            </ul>
          ) : (
            <SharedList key={tab} conversationId={group.id} kind={tab} query={query.trim().toLowerCase()} />
          )}
        </div>
      </div>
    </section>
  );
}
