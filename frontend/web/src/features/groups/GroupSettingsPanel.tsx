import { useRef, useState, type ChangeEvent } from 'react';
import { Icon, Modal } from '../../components/ui/index.ts';
import { GroupAvatar, PHOTO_TYPES, UserAvatar } from '../../shared/photos/index.ts';
import { SettingsRow } from '../settings/SettingsRow.tsx';
import type { GroupDto, GroupMemberDto } from './types.ts';
import '../settings/settings.css';
import './groups.css';

export interface GroupSettingsPanelProps {
  group: GroupDto;
  members: readonly GroupMemberDto[];
  memberName: (member: GroupMemberDto) => string;
  isOwner: boolean;
  canEditInfo: boolean;
  canInvite: boolean;
  pendingInvites: number;
  joinRequests: number;
  photoBusy?: boolean;
  /** Without it the photo cannot be changed. */
  onChangePhoto?: (file: File) => void;
  onRemovePhoto?: () => void;
  onEdit: () => void;
  onOpenPermissions: () => void;
  onOpenMembers: () => void;
  onAddMembers: () => void;
  onOpenInvites: () => void;
  onMakeOwner: (userId: string) => void;
  onLeave: () => void;
  onDelete: () => void;
}

/** Everything that can be set about a group. Members who may not change it see it as text. */
export function GroupSettingsPanel({
  group,
  members,
  memberName,
  isOwner,
  canEditInfo,
  canInvite,
  pendingInvites,
  joinRequests,
  photoBusy = false,
  onChangePhoto,
  onRemovePhoto,
  onEdit,
  onOpenPermissions,
  onOpenMembers,
  onAddMembers,
  onOpenInvites,
  onMakeOwner,
  onLeave,
  onDelete,
}: GroupSettingsPanelProps) {
  const photoInput = useRef<HTMLInputElement>(null);
  const [choosingOwner, setChoosingOwner] = useState(false);
  const owner = members.find((member) => member.userId === group.ownerId);
  const others = members.filter((member) => member.userId !== group.ownerId);
  const canEditPhoto = canEditInfo && Boolean(onChangePhoto);
  const photoLabel = group.avatarUrl ? 'Change group photo' : 'Add group photo';
  const avatar = <GroupAvatar id={group.id} name={group.name} avatarUrl={group.avatarUrl} size={112} />;

  function pickPhoto(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (file) onChangePhoto?.(file);
  }

  return (
    <div className="cu-settings-page">
      <header className="cu-settings-hero">
        {canEditPhoto ? (
          <>
            <input ref={photoInput} type="file" accept={PHOTO_TYPES.join(',')} hidden onChange={pickPhoto} />
            <button
              type="button"
              className="cu-profile-photo-button"
              aria-label={photoLabel}
              title={photoLabel}
              aria-busy={photoBusy}
              disabled={photoBusy}
              onClick={() => photoInput.current?.click()}
            >
              {avatar}
              <span className="cu-profile-photo-badge">
                <Icon name="camera" size={18} />
              </span>
            </button>
          </>
        ) : (
          avatar
        )}
        <h2 className="cu-settings-name">{group.name}</h2>
        {group.description?.trim() && <p className="cu-group-settings-desc">{group.description.trim()}</p>}
      </header>

      {canEditInfo && (
        <div className="cu-settings-group">
          <SettingsRow icon="edit" label="Name and description" onClick={onEdit} />
          {canEditPhoto && group.avatarUrl && onRemovePhoto && (
            <SettingsRow icon="trash" label="Remove group photo" disabled={photoBusy} onClick={onRemovePhoto} />
          )}
        </div>
      )}

      <div className="cu-settings-group">
        <SettingsRow icon="lock" label="Permissions" onClick={onOpenPermissions} />
      </div>

      <section className="cu-settings-group" aria-labelledby="cu-group-owner">
        <h2 id="cu-group-owner" className="cu-settings-heading cu-settings-heading-row">
          Owner
        </h2>
        {owner && (
          <div className="cu-settings-item">
            <UserAvatar id={owner.userId} name={memberName(owner)} size={42} />
            <span className="cu-settings-item-label cu-group-settings-name">{memberName(owner)}</span>
          </div>
        )}
        {isOwner && others.length > 0 && (
          <SettingsRow icon="shield" label="Transfer ownership" onClick={() => setChoosingOwner(true)} />
        )}
      </section>

      <section className="cu-settings-group" aria-labelledby="cu-group-members">
        <h2 id="cu-group-members" className="cu-settings-heading cu-settings-heading-row">
          Members
        </h2>
        <SettingsRow icon="users" label="All members" value={String(members.length)} onClick={onOpenMembers} />
        {isOwner && joinRequests > 0 && (
          <SettingsRow icon="user" label="Join requests" value={String(joinRequests)} onClick={onOpenMembers} />
        )}
        {canInvite && <SettingsRow icon="userAdd" label="Add members" onClick={onAddMembers} />}
        {canInvite && (
          <SettingsRow
            icon="link"
            label="Invite links"
            value={pendingInvites > 0 ? `${pendingInvites} active` : undefined}
            onClick={onOpenInvites}
          />
        )}
      </section>

      <section className="cu-settings-group" aria-label="Leave or delete">
        <SettingsRow icon="leave" label="Leave group" danger onClick={onLeave} />
        {isOwner && <SettingsRow icon="trash" label="Delete group" danger onClick={onDelete} />}
      </section>

      <Modal
        open={choosingOwner}
        onClose={() => setChoosingOwner(false)}
        title="Transfer ownership"
        subtitle="Choose the new owner. You stay in the group as a member."
        size="sm"
      >
        <ul className="cu-group-owner-list">
          {others.map((member) => (
            <li key={member.userId}>
              <button
                type="button"
                className="cu-settings-item"
                onClick={() => {
                  setChoosingOwner(false);
                  onMakeOwner(member.userId);
                }}
              >
                <UserAvatar id={member.userId} name={memberName(member)} size={42} />
                <span className="cu-settings-item-label cu-group-settings-name">{memberName(member)}</span>
              </button>
            </li>
          ))}
        </ul>
      </Modal>
    </div>
  );
}
