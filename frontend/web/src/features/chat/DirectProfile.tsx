import { useState } from 'react';
import { Alert, Badge, Icon, PopupMenu, type MenuItem } from '../../components/ui/index.ts';
import { isFlagOn } from '../../shared/flags/index.ts';
import { UserAvatar } from '../../shared/photos/index.ts';
import { ProfileSections, type ProfileSection } from '../blocks/ProfileSections.tsx';
import { ProfileTiles, type ProfileTile } from '../blocks/ProfileTiles.tsx';
import { useBlockUser } from '../blocks/useBlockUser.ts';
import type { CallType } from '../calls/types.ts';
import type { ContactDto } from '../groups/types.ts';
import { FriendRefusal } from '../friends/FriendRefusal.tsx';
import { FriendshipActions } from '../friends/FriendshipActions.tsx';
import { refusalText } from '../friends/friendLogic.ts';
import type { FriendAccessDto } from '../friends/types.ts';
import { SharedMedia } from './SharedMedia.tsx';
import type { DirectChatDto } from './types.ts';

export interface DirectProfileProps {
  chat: DirectChatDto;
  name: string;
  /** "online", "last seen …" */
  status: string;
  online?: boolean;
  contact?: ContactDto | null;
  callingType?: CallType | null;
  /** Without it calls are not offered. */
  onCall?: (type: CallType) => void;
  inCall?: boolean;
  onReturnToCall?: () => void;
  /** Back to where this page was opened from. */
  onBack: () => void;
  onOpenChat: () => void;
  onOpenSection?: (section: ProfileSection) => void;
  onOpenGroup?: (groupId: string) => void;
  onToggleMute?: () => Promise<void>;
  onBlockedChange?: () => void;
  /** How I stand with them; while it is not known the chat's own state counts. */
  access?: FriendAccessDto;
}

/** The profile of the other person of a personal chat, in the place of the chat. */
export function DirectProfile({
  chat,
  name,
  status,
  online,
  contact,
  callingType = null,
  onCall,
  inCall = false,
  onReturnToCall,
  onBack,
  onOpenChat,
  onOpenSection,
  onOpenGroup,
  onToggleMute,
  onBlockedChange,
  access,
}: DirectProfileProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [muting, setMuting] = useState(false);
  const block = useBlockUser({ userId: chat.peerUserId, displayName: name, onChanged: onBlockedChange });
  const muted = chat.muted ?? false;

  const menu: MenuItem[] = [
    ...(block.available && !block.loading
      ? [
          {
            id: 'block',
            label: block.blocked ? 'Unblock user' : 'Block user',
            icon: 'block' as const,
            danger: !block.blocked,
            onSelect: () => void block.toggle(),
          },
        ]
      : []),
  ];

  const tiles: ProfileTile[] = [
    { id: 'chat', icon: 'chat', label: 'Open Chat', onSelect: onOpenChat },
    ...(inCall && onReturnToCall
      ? [
          {
            id: 'return-call',
            icon: 'phone' as const,
            label: 'Return to call',
            title: 'Return to call',
            onSelect: onReturnToCall,
          },
        ]
      : onCall && access?.canCall !== false
        ? ([['AUDIO', 'phone', 'Call'], ['VIDEO', 'video', 'Video Call']] as const).map(([type, icon, label]) => ({
            id: type,
            icon,
            label,
            title: `${type === 'AUDIO' ? 'Audio' : 'Video'} call ${name}`,
            busy: callingType === type,
            disabled: !(access?.canCall ?? chat.canSend) || callingType !== null,
            onSelect: () => onCall(type),
          }))
        : []),
    ...(onToggleMute
      ? [
          {
            id: 'mute',
            icon: muted ? ('bellOff' as const) : ('bell' as const),
            label: muted ? 'Unmute' : 'Mute',
            title: muted ? 'Turn notifications on' : 'Turn notifications off',
            busy: muting,
            onSelect: () => {
              setMuting(true);
              void onToggleMute().finally(() => setMuting(false));
            },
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
            busy: block.busy,
            expanded: menuOpen,
            onSelect: () => setMenuOpen(!menuOpen),
          },
        ]
      : []),
  ];

  const refused = !block.blocked && refusalText(name, access) !== null;
  const others = (contact?.sharedGroupCount ?? 0) - 1;

  return (
    <div className="cu-profile">
      <header className="cu-page-header">
        <button type="button" className="cu-icon-btn" aria-label="Back" onClick={onBack}>
          <Icon name="back" />
        </button>
        <h1 className="cu-page-title">Profile</h1>
      </header>
      <div className="cu-profile-scroll">
        <div className="cu-profile-inner">
          <section className="cu-profile-top">
            <UserAvatar id={chat.peerUserId} name={name} size={140} online={online} />
            <h2>{name}</h2>
            <p>{status}</p>
            {block.blocked && <Badge tone="warning">Blocked</Badge>}
          </section>

          {block.error && (
            <Alert tone="danger" title="Action failed" onDismiss={block.clearError}>
              {block.error}
            </Alert>
          )}

          <div className="cu-profile-actions">
            <ProfileTiles tiles={tiles} />
            {menuOpen && (
              <PopupMenu label="More" className="cu-profile-menu" items={menu} onClose={() => setMenuOpen(false)} />
            )}
          </div>

          {refused && <FriendRefusal userId={chat.peerUserId} name={name} access={access} />}
          {access && !(refused && (access.relation === 'NONE' || access.relation === 'INCOMING')) && (
            <FriendshipActions key={access.relation} name={name} access={access} />
          )}

          {contact?.primarySharedGroupName && (
            <section className="cu-profile-info">
              <button
                type="button"
                className="cu-popup-item"
                disabled={!onOpenGroup}
                onClick={() => contact.primarySharedGroupId && onOpenGroup?.(contact.primarySharedGroupId)}
              >
                <Icon name="users" />
                <span className="cu-popup-label">
                  {contact.primarySharedGroupName}
                  {others > 0 && ` and ${others} more`}
                  <small>{contact.sharedGroupCount === 1 ? 'Group in common' : 'Groups in common'}</small>
                </span>
              </button>
            </section>
          )}

          {onOpenSection && (
            <ProfileSections
              label="Parts of this chat"
              // Nobody sees where the other is after one of them blocked the other.
              hidden={chat.canSend ? [] : ['map']}
              onOpen={onOpenSection}
            />
          )}

          {isFlagOn('FEATURE_SHARED_MEDIA') && <SharedMedia conversationId={chat.conversationId} />}
        </div>
      </div>
    </div>
  );
}
