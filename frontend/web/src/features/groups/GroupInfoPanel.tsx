import { useRef, useState, type ChangeEvent, type ReactNode, type UIEvent } from 'react';
import { Icon, PopupMenu, type MenuItem } from '../../components/ui/index.ts';
import { isFlagOn } from '../../shared/flags/index.ts';
import { GroupAvatar, PHOTO_TYPES, UserAvatar } from '../../shared/photos/index.ts';
import { ProfileSections } from '../blocks/ProfileSections.tsx';
import { membersLabel, presenceLabel, type GroupPresence } from '../chat/presence.ts';
import { SafetyNumberModal, useE2ee } from '../e2ee/index.ts';
import { listMembers } from './groupMembers.ts';
import { defaultGroupPermissions, summarizeGroupPermissions } from './groupPermissions.ts';
import { groupSettingsMenu, type GroupSettingsChange } from './groupSettings.ts';
import type { GroupTabId } from './groupTabs.ts';
import type {
  GroupBanDto,
  GroupDto,
  GroupJoinRequestDto,
  GroupMemberDto,
  GroupPermissionsDto,
  GroupSettingsDto,
} from './types.ts';

export interface GroupInfoPanelProps {
  group: GroupDto;
  members: readonly GroupMemberDto[];
  memberName: (member: GroupMemberDto) => string;
  currentUserId?: string;
  isOwner: boolean;
  /** Group owner: may remove people or transfer ownership. */
  canManage: boolean;
  /** Controlled by #2 (editInfoMode): defaults to isOwner. */
  canEditInfo?: boolean;
  /** Controlled by #3 (inviteMembersMode): defaults to canManage. */
  canInvite?: boolean;
  pendingInvites: number;
  /** Who is online and when the others were last seen. */
  presence?: GroupPresence;
  /** What went wrong with the last action. */
  problem?: ReactNode;
  /** Back to where this page was opened from. */
  onClose: () => void;
  /** Opens the chat with its search. */
  onSearch: () => void;
  onOpenSection: (tab: GroupTabId) => void;
  onOpenMedia: () => void;
  onOpenFolders: () => void;
  onEdit: () => void;
  onInvite: () => void;
  onLeave: () => void;
  onDelete: () => void;
  photoBusy?: boolean;
  onChangePhoto?: (file: File) => void;
  onRemovePhoto?: () => void;
  onSelectMember: (member: GroupMemberDto) => void;
  onMakeOwner: (userId: string) => void;
  onRemoveMember: (userId: string) => void;
  onMuteMember?: (member: GroupMemberDto) => void;
  onUnmuteMember?: (userId: string) => void;
  onBanMember?: (userId: string) => void;
  onUnbanMember?: (userId: string) => void;
  bans?: readonly GroupBanDto[];
  joinRequests?: readonly GroupJoinRequestDto[];
  onApproveJoinRequest?: (requestId: string) => void;
  onRejectJoinRequest?: (requestId: string) => void;
  permissions?: GroupPermissionsDto;
  onOpenPermissions?: () => void;
  settings?: GroupSettingsDto;
  /** Offers Mute and Archive. */
  onChangeSettings?: (change: GroupSettingsChange) => void;
}

const ROLE_LABELS = { OWNER: 'Owner', ADMIN: '', MEMBER: '' } as const;
/** Height of the photo above the sticky name; the same as in groupPage.css. */
const PHOTO_HEIGHT = 148;

/** The page of a group, in the place of its chat: shortcuts to its sections and its members. */
export function GroupInfoPanel({
  group,
  members,
  memberName,
  currentUserId,
  isOwner,
  canManage,
  canEditInfo,
  canInvite,
  pendingInvites,
  presence = new Map(),
  problem,
  onClose,
  onSearch,
  onOpenSection,
  onOpenMedia,
  onOpenFolders,
  onEdit,
  onInvite,
  onLeave,
  onDelete,
  photoBusy = false,
  onChangePhoto,
  onRemovePhoto,
  onSelectMember,
  onMakeOwner,
  onRemoveMember,
  onMuteMember,
  onUnmuteMember,
  onBanMember,
  onUnbanMember,
  bans = [],
  joinRequests = [],
  onApproveJoinRequest,
  onRejectJoinRequest,
  permissions,
  onOpenPermissions,
  settings,
  onChangeSettings,
}: GroupInfoPanelProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [memberMenu, setMemberMenu] = useState<string | null>(null);
  const [small, setSmall] = useState(false);
  const [verifyOpen, setVerifyOpen] = useState(false);
  const e2ee = useE2ee();
  const photoInputRef = useRef<HTMLInputElement>(null);
  const allowEditInfo = canEditInfo ?? isOwner;
  const allowInvite = canInvite ?? canManage;
  const canEditPhoto = allowEditInfo && isFlagOn('FEATURE_PROFILE_PHOTO') && Boolean(onChangePhoto);

  function handleScroll({ currentTarget }: UIEvent<HTMLDivElement>) {
    setSmall(currentTarget.scrollTop >= PHOTO_HEIGHT);
  }

  function handlePhotoSelect(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (file && onChangePhoto) {
      onChangePhoto(file);
    }
  }

  const [mute, archive] = onChangeSettings ? groupSettingsMenu(settings, onChangeSettings) : [];
  const canOpenPermissions = isOwner && Boolean(onOpenPermissions);
  const effectivePermissions = permissions ?? defaultGroupPermissions(group.id);

  const menu: MenuItem[] = [
    { id: 'search', label: 'Search', icon: 'search', onSelect: onSearch },
    ...(e2ee.ready
      ? [{ id: 'verify-e2ee', label: 'Verify encryption', icon: 'lock' as const, onSelect: () => setVerifyOpen(true) }]
      : []),
    ...(mute ? [mute] : []),
    ...(archive ? [archive] : []),
    ...(canOpenPermissions
      ? [{ id: 'permissions', label: 'Group permissions', icon: 'lock' as const, onSelect: onOpenPermissions! }]
      : []),
    ...(allowInvite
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
    ...(canEditPhoto
      ? [
          {
            id: 'photo',
            label: group.avatarUrl ? 'Change group photo' : 'Add group photo',
            icon: 'camera' as const,
            onSelect: () => photoInputRef.current?.click(),
          },
          ...(group.avatarUrl && onRemovePhoto
            ? [{ id: 'remove-photo', label: 'Remove group photo', icon: 'trash' as const, onSelect: onRemovePhoto }]
            : []),
        ]
      : []),
    ...(allowEditInfo ? [{ id: 'edit', label: 'Edit group', icon: 'edit' as const, onSelect: onEdit }] : []),
    { id: 'leave', label: 'Leave group', icon: 'leave', divider: true, onSelect: onLeave },
    ...(isOwner
      ? [{ id: 'delete', label: 'Delete group', icon: 'trash' as const, danger: true, onSelect: onDelete }]
      : []),
  ];

  const owner = members.find((member) => member.userId === group.ownerId);
  const shown = listMembers(members, memberName, presence);

  function manageMenu(member: GroupMemberDto): MenuItem[] {
    if (!isOwner || member.userId === group.ownerId || member.userId === currentUserId) return [];
    const muted = Boolean(member.chatMuted);
    return [
      ...(muted && onUnmuteMember
        ? [{ id: 'unmute', label: 'Unmute in chat', icon: 'bell' as const, onSelect: () => onUnmuteMember(member.userId) }]
        : !muted && onMuteMember
          ? [{ id: 'mute', label: 'Mute in chat', icon: 'lock' as const, onSelect: () => onMuteMember(member) }]
          : []),
      { id: 'owner', label: 'Make owner', icon: 'shield' as const, onSelect: () => onMakeOwner(member.userId) },
      {
        id: 'remove',
        label: 'Remove from group',
        icon: 'trash' as const,
        danger: true,
        onSelect: () => onRemoveMember(member.userId),
      },
      ...(onBanMember
        ? [
            {
              id: 'ban',
              label: 'Ban from group',
              icon: 'block' as const,
              danger: true,
              onSelect: () => onBanMember(member.userId),
            },
          ]
        : []),
    ];
  }

  return (
    <section className="cu-info" aria-label="Group info">
      <button type="button" className="cu-icon-btn cu-info-back" aria-label="Back" autoFocus onClick={onClose}>
        <Icon name="back" />
      </button>
      <button
        type="button"
        className="cu-icon-btn cu-info-more"
        aria-label="More"
        title="More actions"
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        onClick={() => setMenuOpen(!menuOpen)}
      >
        <Icon name="more" />
      </button>
      {menuOpen && (
        <PopupMenu label="More" className="cu-info-menu cu-info-top-menu" items={menu} onClose={() => setMenuOpen(false)} />
      )}
      <div className="cu-info-scroll" onScroll={handleScroll}>
        <div className="cu-info-photo">
          <div className="cu-info-avatar-wrap">
            <GroupAvatar id={group.id} name={group.name} avatarUrl={group.avatarUrl} size={112} />
            {canEditPhoto && (
              <>
                <input
                  ref={photoInputRef}
                  type="file"
                  accept={PHOTO_TYPES.join(',')}
                  hidden
                  onChange={handlePhotoSelect}
                />
                <button
                  type="button"
                  className="cu-info-photo-edit"
                  aria-label={group.avatarUrl ? 'Change group photo' : 'Add group photo'}
                  title={group.avatarUrl ? 'Change group photo' : 'Add group photo'}
                  disabled={photoBusy}
                  onClick={() => photoInputRef.current?.click()}
                >
                  <Icon name="camera" size={16} />
                </button>
                {group.avatarUrl && onRemovePhoto && (
                  <button
                    type="button"
                    className="cu-info-photo-remove"
                    aria-label="Remove group photo"
                    title="Remove group photo"
                    disabled={photoBusy}
                    onClick={onRemovePhoto}
                  >
                    <Icon name="trash" size={14} />
                  </button>
                )}
              </>
            )}
          </div>
        </div>
        <div className={small ? 'cu-info-name cu-info-name-small' : 'cu-info-name'}>
          <h1 title={group.name}>{group.name}</h1>
          <p>{membersLabel(group.memberCount, presence)}</p>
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
          {canOpenPermissions && (
            <button type="button" className="cu-info-row cu-info-row-btn" onClick={onOpenPermissions}>
              <Icon name="lock" />
              <span className="cu-info-text">
                <span>Group permissions</span>
                <small>{summarizeGroupPermissions(effectivePermissions)}</small>
              </span>
            </button>
          )}
          <ProfileSections
            label="Parts of this group"
            onOpen={(section) =>
              section === 'media'
                ? onOpenMedia()
                : section === 'folders'
                  ? onOpenFolders()
                  : onOpenSection(section)
            }
          />
        </div>

        <div className="cu-info-list">
          <h2 className="cu-info-members-head">
            Members <span>{shown.length}</span>
          </h2>
          <ul aria-label="Members">
            {allowInvite && (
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
                    {member.chatMuted && (
                      <small className="cu-info-role cu-info-role-muted">Muted</small>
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
          </ul>
        </div>

        {isOwner && joinRequests.length > 0 && (
          <div className="cu-info-list">
            <h2 className="cu-info-members-head">
              Pending join requests <span>{joinRequests.length}</span>
            </h2>
            <ul aria-label="Pending join requests">
              {joinRequests.map((req) => (
                <li key={req.id} className="cu-info-row cu-info-mod-row">
                  <div className="cu-info-member-btn">
                    <UserAvatar id={req.userId} name={req.displayName ?? 'Applicant'} size={36} />
                    <span className="cu-info-member-name">
                      {req.displayName ?? 'Unknown user'}
                      <span className="cu-member-seen">
                        Requested {new Date(req.createdAt).toLocaleDateString()}
                      </span>
                    </span>
                  </div>
                  <div className="cu-info-mod-actions">
                    {onApproveJoinRequest && (
                      <button
                        type="button"
                        className="cu-info-mod-btn cu-info-mod-approve"
                        onClick={() => onApproveJoinRequest(req.id)}
                      >
                        Approve
                      </button>
                    )}
                    {onRejectJoinRequest && (
                      <button
                        type="button"
                        className="cu-info-mod-btn cu-info-mod-danger"
                        onClick={() => onRejectJoinRequest(req.id)}
                      >
                        Reject
                      </button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          </div>
        )}

        {isOwner && bans.length > 0 && (
          <div className="cu-info-list">
            <h2 className="cu-info-members-head">
              Banned members <span>{bans.length}</span>
            </h2>
            <ul aria-label="Banned members">
              {bans.map((ban) => (
                <li key={ban.userId} className="cu-info-row cu-info-mod-row">
                  <div className="cu-info-member-btn">
                    <UserAvatar id={ban.userId} name={ban.displayName ?? 'Banned user'} size={36} />
                    <span className="cu-info-member-name">
                      {ban.displayName ?? 'Unknown user'}
                      {ban.reason && <span className="cu-member-seen">Reason: {ban.reason}</span>}
                    </span>
                  </div>
                  {onUnbanMember && (
                    <button
                      type="button"
                      className="cu-info-mod-btn"
                      onClick={() => onUnbanMember(ban.userId)}
                    >
                      Unban
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
      <SafetyNumberModal
        open={verifyOpen}
        title="Group encryption safety number"
        loadFingerprint={() => e2ee.computeGroupSafetyNumber(group.id)}
        onClose={() => setVerifyOpen(false)}
      />
    </section>
  );
}
