import { Fragment, type ReactNode } from 'react';
import { Avatar, Badge, Icon, type IconName } from '../../components/ui/index.ts';
import { membersLabel, presenceLabel, type GroupPresence } from '../chat/presence.ts';
import { DirectCallButtons } from '../calls/DirectCallButtons.tsx';
import { DirectChatButton } from '../chat/DirectChatButton.tsx';
import { UserAvatar } from '../../shared/photos/index.ts';
import { groupSettingsMenu, type GroupSettingsChange } from './groupSettings.ts';
import type { GroupTabId } from './groupTabs.ts';
import type { GroupDto, GroupMemberDto, GroupSettingsDto } from './types.ts';

export interface GroupInfoPanelProps {
  group: GroupDto;
  members: readonly GroupMemberDto[];
  memberName: (member: GroupMemberDto) => string;
  myRole: string;
  isOwner: boolean;
  canManageInvites: boolean;
  pendingInvites: number;
  /** Who is online and when the others were last seen. */
  presence?: GroupPresence;
  onClose: () => void;
  onOpenSection: (tab: GroupTabId) => void;
  onOpenPhotos: () => void;
  onEdit: () => void;
  onInvite: () => void;
  onLeave: () => void;
  onDelete: () => void;
  settings?: GroupSettingsDto;
  /** Offers Mute and Archive. */
  onChangeSettings?: (change: GroupSettingsChange) => void;
  /** Opens a member profile drawer/modal when clicked. */
  onSelectMember?: (member: GroupMemberDto) => void;
  /** Photos, files and links of the chat. */
  sharedMedia?: ReactNode;
}

const ROLE_LABELS = { OWNER: 'Owner', ADMIN: 'Admin', MEMBER: '' } as const;

/** The panel on the right of a chat: the group, its shared things and its members. */
export function GroupInfoPanel({
  group,
  members,
  memberName,
  myRole,
  isOwner,
  canManageInvites,
  pendingInvites,
  presence = new Map(),
  onClose,
  onOpenSection,
  onOpenPhotos,
  onEdit,
  onInvite,
  onLeave,
  onDelete,
  settings,
  onChangeSettings,
  onSelectMember,
  sharedMedia,
}: GroupInfoPanelProps) {
  const owner = members.find((member) => member.role === 'OWNER' || member.userId === group.ownerId);

  const row = (icon: IconName, label: string, onSelect: () => void, end?: ReactNode, danger = false) => (
    <button
      type="button"
      className={['cu-popup-item', danger ? 'cu-popup-item-danger' : ''].filter(Boolean).join(' ')}
      onClick={onSelect}
    >
      <Icon name={icon} />
      <span className="cu-popup-label">{label}</span>
      {end}
    </button>
  );

  return (
    <aside className="cu-info" aria-label="Group info">
      <header className="cu-page-header">
        <button type="button" className="cu-icon-btn" aria-label="Close group info" onClick={onClose}>
          <Icon name="close" />
        </button>
        <h2 className="cu-page-title">Group info</h2>
        {isOwner && (
          <button type="button" className="cu-icon-btn cu-info-edit" aria-label="Edit group" onClick={onEdit}>
            <Icon name="edit" />
          </button>
        )}
      </header>

      <div className="cu-info-scroll">
        <section className="cu-info-top">
          <Avatar id={group.id} name={group.name} size={110} />
          <h3>{group.name}</h3>
          <p>{membersLabel(group.memberCount, presence)}</p>
          <Badge tone={isOwner ? 'accent' : 'neutral'}>You: {myRole.toLowerCase()}</Badge>
        </section>

        <section>
          {group.description?.trim() && <p className="cu-info-desc">{group.description}</p>}
          <dl className="cu-info-facts">
            <dt>Owner</dt>
            <dd>{owner ? memberName(owner) : 'Group Owner'}</dd>
            <dt>Created</dt>
            <dd>{new Date(group.createdAt).toLocaleString()}</dd>
            <dt>Updated</dt>
            <dd>{new Date(group.updatedAt).toLocaleString()}</dd>
          </dl>
        </section>

        <section>
          {row('image', 'Photos', onOpenPhotos)}
          {row('receipt', 'Expenses', () => onOpenSection('expenses'))}
          {row('card', 'Payments', () => onOpenSection('payments'))}
          {row('calendar', 'Events', () => onOpenSection('events'))}
          {row('pin', 'Map', () => onOpenSection('map'))}
        </section>

        <section>
          {row('users', 'Members', () => onOpenSection('members'), <span>{group.memberCount}</span>)}
          {row(
            'link',
            'Invites',
            () => onOpenSection('invites'),
            pendingInvites > 0 ? <span className="cu-count">{pendingInvites}</span> : undefined,
          )}
          {canManageInvites && row('user', 'Invite someone', onInvite)}
          <ul className="cu-info-members" aria-label="Members">
            {members.map((member) => (
              <li key={member.userId} className="cu-info-member-row">
                {onSelectMember ? (
                  <button
                    type="button"
                    className="cu-info-member-btn"
                    onClick={() => onSelectMember(member)}
                  >
                    <UserAvatar
                      id={member.userId}
                      name={memberName(member)}
                      size={40}
                      online={presence.get(member.userId)?.online}
                    />
                    <span className="cu-info-member-name">
                      {memberName(member)}
                      <span className="cu-member-seen">{presenceLabel(presence.get(member.userId))}</span>
                    </span>
                    {ROLE_LABELS[member.role] && <small>{ROLE_LABELS[member.role]}</small>}
                  </button>
                ) : (
                  <div className="cu-info-member-btn">
                    <UserAvatar
                      id={member.userId}
                      name={memberName(member)}
                      size={40}
                      online={presence.get(member.userId)?.online}
                    />
                    <span className="cu-info-member-name">
                      {memberName(member)}
                      <span className="cu-member-seen">{presenceLabel(presence.get(member.userId))}</span>
                    </span>
                    {ROLE_LABELS[member.role] && <small>{ROLE_LABELS[member.role]}</small>}
                  </div>
                )}
                <DirectChatButton
                  targetUserId={member.userId}
                  displayName={memberName(member)}
                  compact
                />
                <DirectCallButtons
                  targetUserId={member.userId}
                  displayName={memberName(member)}
                  compact
                />
              </li>
            ))}
          </ul>
        </section>

        <section>
          {onChangeSettings &&
            groupSettingsMenu(settings, onChangeSettings).map((item) => (
              <Fragment key={item.id}>{row(item.icon, item.label, () => item.onSelect?.())}</Fragment>
            ))}
          {row('leave', 'Leave group', onLeave, undefined, true)}
          {isOwner && row('trash', 'Delete group', onDelete, undefined, true)}
        </section>

        {sharedMedia}
      </div>
    </aside>
  );
}
