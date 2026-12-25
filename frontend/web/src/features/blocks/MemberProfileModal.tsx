import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Alert, Badge, Button, Icon, Modal, Spinner, useToast } from '../../components/ui/index.ts';
import { useAuth } from '../../shared/auth/index.ts';
import { isFlagOn } from '../../shared/flags/index.ts';
import { UserAvatar } from '../../shared/photos/index.ts';
import { startOrOpenDirectCall, useOptionalCalls } from '../calls/callsContext.ts';
import { type CallType } from '../calls/types.ts';
import { DirectChatButton } from '../chat/DirectChatButton.tsx';
import { formatApiErrorMessage } from '../groups/validation.ts';
import { createBlocksClient } from './blocksClient.ts';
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
  /** Optional extra action buttons (e.g., direct call / direct chat in later PRs). */
  actions?: ReactNode;
  onBlockedChange?: (userId: string, blocked: boolean) => void;
  /** Optional pre-seeded block state for isolated tests. */
  initialBlockedByMe?: boolean;
}

function MemberProfileContent({
  member,
  onClose,
  actions,
  onBlockedChange,
  initialBlockedByMe,
}: {
  member: ProfileSubject;
  onClose: () => void;
  actions?: ReactNode;
  onBlockedChange?: (userId: string, blocked: boolean) => void;
  initialBlockedByMe?: boolean;
}) {
  const { authorizedFetch, apiBaseUrl, user } = useAuth();
  const { showToast } = useToast();
  const calls = useOptionalCalls();
  const blocksClient = useMemo(
    () => createBlocksClient(authorizedFetch, apiBaseUrl),
    [authorizedFetch, apiBaseUrl],
  );

  const blocksEnabled = isFlagOn('FEATURE_USER_BLOCKS');
  const directCallsEnabled = isFlagOn('FEATURE_DIRECT_CALLS');
  const isSelf = user?.id === member.userId;

  const [blockedByMe, setBlockedByMe] = useState(initialBlockedByMe ?? false);
  const [statusLoading, setStatusLoading] = useState(
    !isSelf && blocksEnabled && initialBlockedByMe === undefined,
  );
  const [busy, setBusy] = useState(false);
  const [callingType, setCallingType] = useState<CallType | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (isSelf || !blocksEnabled || initialBlockedByMe !== undefined) return;
    let cancelled = false;
    blocksClient
      .getBlockStatus(member.userId)
      .then((res) => {
        if (!cancelled) setBlockedByMe(res.blockedByMe);
      })
      .catch(() => {
        if (!cancelled) setBlockedByMe(false);
      })
      .finally(() => {
        if (!cancelled) setStatusLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [member.userId, isSelf, blocksEnabled, blocksClient, initialBlockedByMe]);

  async function toggleBlock() {
    if (isSelf || busy) return;
    setBusy(true);
    setError(null);
    try {
      const next = blockedByMe
        ? await blocksClient.unblockUser(member.userId)
        : await blocksClient.blockUser(member.userId);
      setBlockedByMe(next.blockedByMe);
      onBlockedChange?.(member.userId, next.blockedByMe);
      showToast({
        tone: 'success',
        title: next.blockedByMe ? 'User blocked' : 'User unblocked',
        message: next.blockedByMe
          ? `${member.displayName} is blocked and cannot call or message you.`
          : `${member.displayName} was removed from your blocked list.`,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update block setting.');
    } finally {
      setBusy(false);
    }
  }

  async function startDirectCall(type: CallType) {
    if (!calls || isSelf || callingType) return;
    setCallingType(type);
    setError(null);
    try {
      await startOrOpenDirectCall(calls, member.userId, type);
      onClose();
    } catch (err) {
      setError(formatApiErrorMessage(err, 'Unable to start direct call.'));
    } finally {
      setCallingType(null);
    }
  }

  return (
    <div className="cu-member-profile">
      <UserAvatar
        id={member.userId}
        name={member.displayName}
        size={84}
        online={member.online}
      />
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
      {blockedByMe && <Badge tone="warning">Blocked</Badge>}

      {error && (
        <Alert tone="danger" title="Action failed" onDismiss={() => setError(null)}>
          {error}
        </Alert>
      )}

      <div className="cu-member-profile-actions">
        {actions}
        {!isSelf && !blockedByMe && (
          <DirectChatButton
            targetUserId={member.userId}
            displayName={member.displayName}
            variant="primary"
            label="Message"
            onOpened={() => onClose()}
          />
        )}
        {!isSelf && directCallsEnabled && calls && !blockedByMe && (
          <>
            <Button
              variant="primary"
              size="sm"
              loading={callingType === 'AUDIO'}
              disabled={busy || callingType !== null}
              onClick={() => void startDirectCall('AUDIO')}
            >
              <Icon name="phone" size={16} /> Audio call
            </Button>
            <Button
              variant="secondary"
              size="sm"
              loading={callingType === 'VIDEO'}
              disabled={busy || callingType !== null}
              onClick={() => void startDirectCall('VIDEO')}
            >
              <Icon name="video" size={16} /> Video call
            </Button>
          </>
        )}
        {!isSelf && blocksEnabled && (
          statusLoading ? (
            <Spinner size="sm" label="Checking status..." />
          ) : (
            <Button
              variant={blockedByMe ? 'secondary' : 'danger'}
              size="sm"
              loading={busy}
              onClick={() => void toggleBlock()}
            >
              {blockedByMe ? 'Unblock user' : 'Block user'}
            </Button>
          )
        )}
      </div>
    </div>
  );
}

export function MemberProfileModal({
  member,
  onClose,
  actions,
  onBlockedChange,
  initialBlockedByMe,
}: MemberProfileModalProps) {
  return (
    <Modal open={member !== null} onClose={onClose} title="Member profile" size="sm">
      {member && (
        <MemberProfileContent
          key={member.userId}
          member={member}
          onClose={onClose}
          actions={actions}
          onBlockedChange={onBlockedChange}
          initialBlockedByMe={initialBlockedByMe}
        />
      )}
    </Modal>
  );
}
