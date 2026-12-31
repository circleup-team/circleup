import { useState, type ReactNode } from 'react';
import { Alert, Badge, Modal } from '../../components/ui/index.ts';
import { useAuth } from '../../shared/auth/index.ts';
import { isFlagOn } from '../../shared/flags/index.ts';
import { UserAvatar } from '../../shared/photos/index.ts';
import { startOrOpenDirectCall, useOptionalCalls } from '../calls/callsContext.ts';
import { useCallEntry } from '../calls/useCallEntry.ts';
import { type CallType } from '../calls/types.ts';
import { useOpenDirectChat } from '../chat/useOpenDirectChat.ts';
import { formatApiErrorMessage } from '../groups/validation.ts';
import { ProfileTiles, type ProfileTile } from './ProfileTiles.tsx';
import { FriendRefusal } from '../friends/FriendRefusal.tsx';
import { FriendshipActions } from '../friends/FriendshipActions.tsx';
import { refusalText } from '../friends/friendLogic.ts';
import { useFriendAccess, type FriendAccessMap } from '../friends/useFriendAccess.ts';
import { useBlockUser } from './useBlockUser.ts';
import './blocks.css';

export interface ProfileSubject {
  userId: string;
  displayName: string;
  role?: string;
  subtitle?: string | null;
  avatarUrl?: string | null;
  online?: boolean;
}

export interface MemberProfileModalProps {
  member: ProfileSubject | null;
  onClose: () => void;
  /** Extra buttons under the tiles. */
  actions?: ReactNode;
  onBlockedChange?: (userId: string, blocked: boolean) => void;
  /** Optional pre-seeded block state for isolated tests. */
  initialBlockedByMe?: boolean;
  initialAccess?: FriendAccessMap;
  title?: string;
}

function MemberProfileContent({
  member,
  onClose,
  actions,
  onBlockedChange,
  initialBlockedByMe,
  initialAccess,
}: Omit<MemberProfileModalProps, 'member'> & { member: ProfileSubject }) {
  const { user } = useAuth();
  const calls = useOptionalCalls();
  const callEntry = useCallEntry();
  const isSelf = user?.id === member.userId;
  const block = useBlockUser({
    userId: member.userId,
    displayName: member.displayName,
    onChanged: onBlockedChange,
    initial: initialBlockedByMe,
  });
  const chat = useOpenDirectChat(member.userId, { onOpened: onClose });
  const { access: known, loading: checking } = useFriendAccess([member.userId], initialAccess);
  const access = known.get(member.userId);
  const refused = !block.blocked && refusalText(member.displayName, access) !== null;
  const [callingType, setCallingType] = useState<CallType | null>(null);
  const [callError, setCallError] = useState<string | null>(null);
  const error = callError ?? block.error;

  async function startDirectCall(type: CallType) {
    if (!calls || callingType) return;
    if (callEntry.inCall) {
      callEntry.returnToCall();
      onClose();
      return;
    }
    setCallingType(type);
    setCallError(null);
    try {
      await startOrOpenDirectCall(calls, member.userId, type);
      onClose();
    } catch (err) {
      setCallError(formatApiErrorMessage(err, 'Unable to start direct call.'));
    } finally {
      setCallingType(null);
    }
  }

  const tiles: ProfileTile[] = [];
  if (!isSelf && !block.blocked) {
    if (chat.open && access?.canMessage !== false) {
      tiles.push({
        id: 'chat',
        icon: 'chat',
        label: 'Message',
        title: `Message ${member.displayName}`,
        busy: chat.busy,
        disabled: checking,
        onSelect: () => void chat.open?.(),
      });
    }
    if (calls && isFlagOn('FEATURE_DIRECT_CALLS') && access?.canCall !== false) {
      if (callEntry.inCall) {
        tiles.push({
          id: 'return-call',
          icon: 'phone',
          label: callEntry.returnLabel,
          title: callEntry.returnLabel,
          onSelect: () => {
            callEntry.returnToCall();
            onClose();
          },
        });
      } else {
        for (const [type, icon, label] of [['AUDIO', 'phone', 'Call'], ['VIDEO', 'video', 'Video']] as const) {
          tiles.push({
            id: type,
            icon,
            label,
            title: `${type === 'AUDIO' ? 'Audio' : 'Video'} call ${member.displayName}`,
            busy: callingType === type,
            disabled: checking || callingType !== null,
            onSelect: () => void startDirectCall(type),
          });
        }
      }
    }
  }
  if (block.available) {
    tiles.push({
      id: 'block',
      icon: 'block',
      label: block.blocked ? 'Unblock' : 'Block',
      title: block.blocked ? 'Unblock user' : 'Block user',
      busy: block.busy || block.loading,
      danger: !block.blocked,
      onSelect: () => void block.toggle(),
    });
  }

  return (
    <div className="cu-member-profile">
      <UserAvatar id={member.userId} name={member.displayName} size={110} online={member.online} />
      <div>
        <h3 className="cu-member-profile-name">{member.displayName}</h3>
        {member.subtitle && <p className="cu-member-profile-sub">{member.subtitle}</p>}
      </div>
      {member.role && (
        <Badge tone={member.role === 'OWNER' ? 'accent' : member.role === 'ADMIN' ? 'warning' : 'neutral'}>
          {member.role}
        </Badge>
      )}
      {isSelf && <Badge tone="neutral">This is you</Badge>}
      {block.blocked && <Badge tone="warning">Blocked</Badge>}

      {error && (
        <Alert
          tone="danger"
          title="Action failed"
          onDismiss={() => {
            setCallError(null);
            block.clearError();
          }}
        >
          {error}
        </Alert>
      )}

      {tiles.length > 0 && <ProfileTiles tiles={tiles} />}
      {refused && <FriendRefusal userId={member.userId} name={member.displayName} access={access} />}
      {!isSelf && access && !(refused && access.relation === 'NONE') && !(refused && access.relation === 'INCOMING') && (
        <FriendshipActions key={access.relation} name={member.displayName} access={access} />
      )}
      {actions}
    </div>
  );
}

/** Someone's profile over the page they were picked on. */
export function MemberProfileModal({ member, onClose, title = 'Member profile', ...props }: MemberProfileModalProps) {
  return (
    <Modal open={member !== null} onClose={onClose} title={title} size="sm">
      {member && <MemberProfileContent key={member.userId} member={member} onClose={onClose} {...props} />}
    </Modal>
  );
}
