import { useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  Input,
  Modal,
  Table,
  useToast,
  type MenuItem,
  type TableColumn,
} from '../../components/ui/index.ts';
import { useOptionalRouter } from '../../app/routerContext.ts';
import { useAuth } from '../../shared/auth/index.ts';
import { isFlagOn } from '../../shared/flags/index.ts';
import {
  deleteGroupPhoto,
  MemberPhotosContext,
  memberPhotos,
  photoProblem,
  uploadGroupPhoto,
} from '../../shared/photos/index.ts';
import { MemberProfileModal, type ProfileSubject } from '../blocks/index.ts';
import { GroupMap } from '../location/GroupMap.tsx';
import { LiveShareBar, LocationModal } from '../location/LocationModal.tsx';
import { CreateFolderModal } from '../media/CreateFolderModal.tsx';
import { useGroupCall } from '../calls/useGroupCall.ts';
import { GroupExpensesPanel } from '../expenses/GroupExpensesPanel.tsx';
import { GroupPaymentsPanel } from '../payments/GroupPaymentsPanel.tsx';
import { GroupEventsPanel } from '../events/GroupEventsPanel.tsx';
import { typingLabel, type TypingParticipant } from '../chat/chatLogic.ts';
import { membersLabel, presenceLabel } from '../chat/presence.ts';
import { useGroupPresence } from '../chat/useGroupPresence.ts';
import { GroupChatPanel } from '../chat/GroupChatPanel.tsx';
import { createChatClient } from '../chat/chatClient.ts';
import { ChatForms } from '../chat/ChatForms.tsx';
import { chatFormItems, type ChatForm } from '../chat/chatFormItems.ts';
import { directChatPath } from '../chat/directChatNavigation.ts';
import { GroupFormModal } from './GroupFormModal.tsx';
import { GroupHeader, SectionHeader } from './GroupHeader.tsx';
import { GroupInfoPanel } from './GroupInfoPanel.tsx';
import { GroupPermissionsPanel } from './GroupPermissionsPanel.tsx';
import { GroupSettingsPanel } from './GroupSettingsPanel.tsx';
import { InvitePeopleCard } from './InvitePeopleCard.tsx';
import { defaultGroupPermissions } from './groupPermissions.ts';
import { emitGroupListEvent } from './groupListEvents.ts';
import { createGroupsClient } from './groupsClient.ts';
import { groupTabPath, type GroupTabId } from './groupTabs.ts';
import { useGroupSettings } from './useGroupSettings.ts';
import { InviteSheetModal } from './InviteSheetModal.tsx';
import type {
  GroupBanDto,
  GroupDto,
  GroupJoinRequestDto,
  GroupMemberDto,
  InviteDto,
} from './types.ts';
import { buildInviteShareUrl, formatApiErrorMessage } from './validation.ts';
import './groups.css';
import './groupPage.css';

export interface GroupHomePageProps {
  groupId: string;
  onBackToGroups: () => void;
  /** Opens an event of the group; the Events tab is shown only when set. */
  onOpenEvent?: (eventId: string) => void;
  /** What of the group is open; the route says it. */
  tab?: GroupTabId;
  onTabChange?: (tab: GroupTabId) => void;
  /** Opens the group's shared chat photos. */
  onOpenPhotos: () => void;
  /** Opens the group's shared chat videos. */
  onOpenVideos: () => void;
  /** Opens the group's photo folders. */
  onOpenFolders: () => void;
}

const SECTION_TITLES: Record<Exclude<GroupTabId, 'overview' | 'chat' | 'info'>, string> = {
  events: 'Events',
  expenses: 'Expenses',
  payments: 'Payments',
  map: 'Map',
  invites: 'Invites',
  settings: 'Group settings',
  permissions: 'Permissions',
};

function displayMemberName(
  member: GroupMemberDto,
  currentUser?: { id: string; name: string } | null,
): string {
  const resolved = member.displayName?.trim();
  if (resolved) {
    return member.userId === currentUser?.id && !resolved.endsWith('(You)')
      ? `${resolved} (You)`
      : resolved;
  }
  if (member.userId === currentUser?.id) {
    return currentUser.name?.trim() ? `${currentUser.name.trim()} (You)` : 'You';
  }
  return 'Unknown member';
}

export function GroupHomePage({
  groupId,
  onBackToGroups,
  onOpenEvent,
  tab: activeTab = 'overview',
  onTabChange,
  onOpenPhotos,
  onOpenVideos,
  onOpenFolders,
}: GroupHomePageProps) {
  const { authorizedFetch, apiBaseUrl, user } = useAuth();
  const { showToast, showNotice } = useToast();
  const client = useMemo(
    () => createGroupsClient(authorizedFetch, apiBaseUrl),
    [authorizedFetch, apiBaseUrl],
  );

  const router = useOptionalRouter();
  const navigate = router?.navigate;

  const { settings: groupSettings, change: changeGroupSettings } = useGroupSettings(client);

  const [group, setGroup] = useState<GroupDto | null>(null);
  const [members, setMembers] = useState<GroupMemberDto[]>([]);
  const [invites, setInvites] = useState<InviteDto[]>([]);
  const [invitesError, setInvitesError] = useState<string | null>(null);
  const [pollModalOpen, setPollModalOpen] = useState(false);
  const [locationModalOpen, setLocationModalOpen] = useState(false);
  const [locationRefreshNonce, setLocationRefreshNonce] = useState(0);
  // The group's page lies over the chat, which stays as it was underneath.
  const infoOpen = activeTab === 'info';
  const [searchOpen, setSearchOpen] = useState(false);
  const presence = useGroupPresence(groupId);
  const groupCall = useGroupCall(groupId);
  const [typingTypers, setTypingTypers] = useState<readonly TypingParticipant[]>([]);
  const typingStatus = typingLabel(typingTypers);
  // The paperclip's form that is open over the chat.
  const [form, setForm] = useState<ChatForm | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionBusy, setActionBusy] = useState(false);
  const [photoBusy, setPhotoBusy] = useState(false);

  const [editOpen, setEditOpen] = useState(false);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [createFolderOpen, setCreateFolderOpen] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [confirmLeaveOpen, setConfirmLeaveOpen] = useState(false);
  const [confirmTransferTarget, setConfirmTransferTarget] = useState<string | null>(null);
  const [confirmRemoveTarget, setConfirmRemoveTarget] = useState<string | null>(null);
  const [muteTarget, setMuteTarget] = useState<GroupMemberDto | null>(null);
  const [muteDurationChoice, setMuteDurationChoice] = useState<string>('3600');
  const [confirmBanTarget, setConfirmBanTarget] = useState<{ userId: string; reason: string } | null>(null);
  const [bans, setBans] = useState<GroupBanDto[]>([]);
  const [joinRequests, setJoinRequests] = useState<GroupJoinRequestDto[]>([]);
  const [chatAccessRefreshNonce, setChatAccessRefreshNonce] = useState(0);
  const [selectedMember, setSelectedMember] = useState<GroupMemberDto | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);

  const isOwner = Boolean(group && user && group.ownerId === user.id);
  const currentUserId = user?.id;

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [loadedGroup, loadedMembers] = await Promise.all([
          client.getGroup(groupId),
          client.listGroupMembers(groupId),
        ]);
        if (cancelled) return;
        setGroup(loadedGroup);
        setMembers(loadedMembers);
        setError(null);

        const isLoadedOwner = Boolean(currentUserId && currentUserId === loadedGroup.ownerId);
        const isLoadedMember = Boolean(
          currentUserId && loadedMembers.some((member) => member.userId === currentUserId),
        );
        const canViewInvites =
          isLoadedOwner ||
          (isLoadedMember && loadedGroup.permissions?.inviteMembersMode === 'EVERYONE');

        if (canViewInvites) {
          try {
            const invitePage = await client.listGroupInvites(groupId, 0, 50);
            if (!cancelled) {
              setInvites(invitePage.content);
              setInvitesError(null);
            }
          } catch (inviteErr) {
            if (!cancelled) {
              setInvites([]);
              setInvitesError(formatApiErrorMessage(inviteErr, 'Unable to load group invites.'));
            }
          }
        } else {
          setInvites([]);
          setInvitesError(null);
        }

        if (isLoadedOwner) {
          const [loadedBans, loadedRequests] = await Promise.all([
            client.listBans(groupId).catch(() => []),
            client.listJoinRequests(groupId).catch(() => []),
          ]);
          if (!cancelled) {
            setBans(loadedBans);
            setJoinRequests(loadedRequests);
          }
        } else {
          setBans([]);
          setJoinRequests([]);
        }
      } catch (err) {
        // Services name a personal chat where they name a group, so a notification can lead here.
        const direct =
          navigate && isFlagOn('FEATURE_DIRECT_CHAT')
            ? await createChatClient(authorizedFetch, apiBaseUrl).getDirectChat(groupId).catch(() => null)
            : null;
        if (cancelled) return;
        if (direct) navigate?.(directChatPath(direct.conversationId), { replace: true });
        else setError(formatApiErrorMessage(err, 'Unable to load group.'));
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [client, groupId, currentUserId, reloadNonce, navigate, authorizedFetch, apiBaseUrl]);

  function openTab(tab: GroupTabId) {
    setSearchOpen(false);
    onTabChange?.(tab);
  }

  function backToChat() {
    const chatPath = groupTabPath(groupId, 'chat');
    const overviewPath = groupTabPath(groupId, 'overview');
    if (router) {
      router.back(chatPath, {
        onlyIfFrom: (from) => from === chatPath || from === overviewPath || from === '/groups',
      });
    } else {
      onTabChange?.('chat');
    }
  }

  /** Back to the info page, or to the settings page where this one was opened from. */
  function backFromSection() {
    const infoPath = groupTabPath(groupId, 'info');
    const settingsPath = groupTabPath(groupId, 'settings');
    const parent = activeTab === 'permissions' ? 'settings' : 'info';
    const opener = activeTab === 'settings' ? [infoPath] : [infoPath, settingsPath];
    if (router) router.back(groupTabPath(groupId, parent), { onlyIfFrom: (from) => opener.includes(from) });
    else onTabChange?.(parent);
  }

  function refreshGroupData() {
    setActionError(null);
    setReloadNonce((n) => n + 1);
  }

  function retryLoad() {
    setLoading(true);
    setError(null);
    setReloadNonce((n) => n + 1);
  }

  const effectiveMembers = useMemo<GroupMemberDto[]>(() => {
    if (members.length > 0) {
      return members;
    }
    if (!group) {
      return [];
    }
    const synthesized: GroupMemberDto[] = [
      {
        groupId: group.id,
        userId: group.ownerId,
        role: 'OWNER',
        displayName: user?.id === group.ownerId ? `${user.name} (You)` : 'Group Owner',
        joinedAt: group.createdAt,
      },
    ];
    if (user && user.id !== group.ownerId) {
      synthesized.push({
        groupId: group.id,
        userId: user.id,
        role: 'MEMBER',
        displayName: `${user.name} (You)`,
        joinedAt: null,
      });
    }
    return synthesized;
  }, [members, group, user]);
  const photos = useMemo(() => memberPhotos(effectiveMembers), [effectiveMembers]);

  const myMembership = effectiveMembers.find((member) => member.userId === user?.id);
  const effectivePermissions = group?.permissions ?? defaultGroupPermissions(groupId);
  const isMember = Boolean(myMembership);
  const canEditGroupInfo = isOwner || (isMember && effectivePermissions.editInfoMode === 'EVERYONE');
  const canManageInvites = isOwner || (isMember && effectivePermissions.inviteMembersMode === 'EVERYONE');

  async function handleDeleteGroup() {
    if (!group) return;
    setActionBusy(true);
    setActionError(null);
    try {
      await client.deleteGroup(group.id);
      setConfirmDeleteOpen(false);
      showToast({
        tone: 'info',
        title: 'Group deleted',
        message: `"${group.name}" has been deleted.`,
      });
      emitGroupListEvent({ type: 'groups-changed' });
      onBackToGroups();
    } catch (err) {
      setConfirmDeleteOpen(false);
      setActionError(formatApiErrorMessage(err, 'Unable to delete group.'));
    } finally {
      setActionBusy(false);
    }
  }

  async function handleRemoveMember(targetUserId: string) {
    setActionBusy(true);
    setActionError(null);
    try {
      await client.removeMember(groupId, targetUserId);
      setConfirmRemoveTarget(null);
      showToast({
        tone: 'success',
        title: 'Member removed',
        message: 'Member was removed from the group.',
      });
      refreshGroupData();
    } catch (err) {
      setConfirmRemoveTarget(null);
      setActionError(formatApiErrorMessage(err, 'Unable to remove member.'));
    } finally {
      setActionBusy(false);
    }
  }

  async function handleTransferOwnership(newOwnerId: string) {
    setActionBusy(true);
    setActionError(null);
    try {
      const updated = await client.transferOwnership(groupId, newOwnerId);
      setGroup(updated);
      setConfirmTransferTarget(null);
      showToast({
        tone: 'success',
        title: 'Ownership transferred',
        message: 'Group owner updated atomically.',
      });
      refreshGroupData();
    } catch (err) {
      setConfirmTransferTarget(null);
      setActionError(formatApiErrorMessage(err, 'Unable to transfer ownership.'));
    } finally {
      setActionBusy(false);
    }
  }

  async function handleMuteMember() {
    if (!muteTarget) return;
    setActionBusy(true);
    setActionError(null);
    try {
      const permanent = muteDurationChoice === 'PERMANENT';
      const durationSeconds = permanent ? undefined : Number(muteDurationChoice);
      await client.muteMember(groupId, muteTarget.userId, permanent ? { permanent: true } : { durationSeconds });
      setMuteTarget(null);
      setChatAccessRefreshNonce((n) => n + 1);
      refreshGroupData();
    } catch (err) {
      setMuteTarget(null);
      setActionError(formatApiErrorMessage(err, 'Unable to mute member.'));
    } finally {
      setActionBusy(false);
    }
  }

  async function handleUnmuteMember(targetUserId: string) {
    setActionBusy(true);
    setActionError(null);
    try {
      await client.unmuteMember(groupId, targetUserId);
      setChatAccessRefreshNonce((n) => n + 1);
      refreshGroupData();
    } catch (err) {
      setActionError(formatApiErrorMessage(err, 'Unable to unmute member.'));
    } finally {
      setActionBusy(false);
    }
  }

  async function handleBanMember() {
    if (!confirmBanTarget) return;
    setActionBusy(true);
    setActionError(null);
    try {
      await client.banMember(groupId, confirmBanTarget.userId, confirmBanTarget.reason);
      setConfirmBanTarget(null);
      setChatAccessRefreshNonce((n) => n + 1);
      refreshGroupData();
    } catch (err) {
      setConfirmBanTarget(null);
      setActionError(formatApiErrorMessage(err, 'Unable to ban member.'));
    } finally {
      setActionBusy(false);
    }
  }

  async function handleUnbanMember(targetUserId: string) {
    setActionBusy(true);
    setActionError(null);
    try {
      await client.unbanMember(groupId, targetUserId);
      refreshGroupData();
    } catch (err) {
      setActionError(formatApiErrorMessage(err, 'Unable to unban member.'));
    } finally {
      setActionBusy(false);
    }
  }

  async function handleApproveJoinRequest(requestId: string) {
    setActionBusy(true);
    setActionError(null);
    try {
      await client.approveJoinRequest(groupId, requestId);
      refreshGroupData();
    } catch (err) {
      setActionError(formatApiErrorMessage(err, 'Unable to approve join request.'));
    } finally {
      setActionBusy(false);
    }
  }

  async function handleRejectJoinRequest(requestId: string) {
    setActionBusy(true);
    setActionError(null);
    try {
      await client.rejectJoinRequest(groupId, requestId);
      refreshGroupData();
    } catch (err) {
      setActionError(formatApiErrorMessage(err, 'Unable to reject join request.'));
    } finally {
      setActionBusy(false);
    }
  }

  async function handleChangeGroupPhoto(file: File) {
    if (!group || photoBusy) return;
    const problem = photoProblem(file);
    if (problem) {
      setActionError(problem);
      return;
    }
    setActionError(null);
    setPhotoBusy(true);
    try {
      const avatarUrl = await uploadGroupPhoto(group.id, file, apiBaseUrl, authorizedFetch);
      const updated = await client.updateGroupAvatar(group.id, avatarUrl);
      setGroup(updated);
      emitGroupListEvent({ type: 'groups-changed' });
    } catch (err) {
      setActionError(formatApiErrorMessage(err, 'Could not update the group photo.'));
    } finally {
      setPhotoBusy(false);
    }
  }

  async function handleRemoveGroupPhoto() {
    if (!group || photoBusy) return;
    setActionError(null);
    setPhotoBusy(true);
    try {
      await deleteGroupPhoto(group.id, authorizedFetch);
      const updated = await client.deleteGroupAvatar(group.id);
      setGroup(updated);
      emitGroupListEvent({ type: 'groups-changed' });
    } catch (err) {
      setActionError(formatApiErrorMessage(err, 'Could not remove the group photo.'));
    } finally {
      setPhotoBusy(false);
    }
  }

  async function handleLeaveGroup() {
    setActionBusy(true);
    setActionError(null);
    try {
      await client.leaveGroup(groupId);
      setConfirmLeaveOpen(false);
      showToast({
        tone: 'info',
        title: 'Left group',
        message: `You left "${group?.name ?? 'the group'}".`,
      });
      emitGroupListEvent({ type: 'groups-changed' });
      onBackToGroups();
    } catch (err) {
      setConfirmLeaveOpen(false);
      setActionError(formatApiErrorMessage(err, 'Unable to leave group.'));
    } finally {
      setActionBusy(false);
    }
  }

  async function handleCancelInvite(inviteId: string) {
    setActionBusy(true);
    setActionError(null);
    try {
      const updated = await client.cancelInvite(groupId, inviteId);
      setInvites((prev) => prev.map((inv) => (inv.id === inviteId ? updated : inv)));
      showToast({
        tone: 'info',
        title: 'Invite revoked',
        message: 'Pending invite has been cancelled.',
      });
    } catch (err) {
      setActionError(formatApiErrorMessage(err, 'Unable to revoke invite.'));
    } finally {
      setActionBusy(false);
    }
  }

  async function handleCopyInviteLink(token: string) {
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard) {
        await navigator.clipboard.writeText(buildInviteShareUrl(token));
        showNotice('Link copied');
      }
    } catch {
      showToast({
        tone: 'warning',
        title: 'Clipboard blocked',
        message: 'Copy the invite link manually.',
      });
    }
  }

  if (loading) {
    return (
      <div className="cu-page-scroll cu-groups-stack" aria-busy="true" aria-label="Loading group">
        <Card>
          <div className="cu-skeleton cu-skeleton-title" />
          <div className="cu-skeleton cu-skeleton-line" />
          <div className="cu-skeleton cu-skeleton-line cu-skeleton-line-short" />
        </Card>
        <Card>
          <div className="cu-skeleton cu-skeleton-line" />
          <div className="cu-skeleton cu-skeleton-line" />
          <div className="cu-skeleton cu-skeleton-line cu-skeleton-line-short" />
        </Card>
      </div>
    );
  }

  if (error || !group) {
    return (
      <div className="cu-page-scroll">
        <Card
          title="Group unavailable"
          actions={
            <div className="cu-groups-actions">
              <Button variant="secondary" size="sm" onClick={retryLoad}>
                Retry
              </Button>
              <Button variant="secondary" size="sm" onClick={onBackToGroups}>
                Back to groups
              </Button>
            </div>
          }
        >
          <Alert tone="danger" title="Could not load group">
            {error ?? 'Group not found.'}
          </Alert>
        </Card>
      </div>
    );
  }

  const inviteColumns: TableColumn<InviteDto>[] = [
    {
      key: 'channel',
      header: 'Channel',
      render: (row) => (
        <div>
          <Badge tone="neutral">{row.channel}</Badge>
          {row.inviteeContact && <div style={{ marginTop: 4 }}>{row.inviteeContact}</div>}
        </div>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      render: (row) => (
        <Badge
          tone={
            row.status === 'PENDING'
              ? 'accent'
              : row.status === 'ACCEPTED'
                ? 'success'
                : 'neutral'
          }
        >
          {row.status}
        </Badge>
      ),
    },
    {
      key: 'expires',
      header: 'Expires',
      render: (row) => new Date(row.expiresAt).toLocaleDateString(),
    },
    {
      key: 'actions',
      header: 'Actions',
      align: 'right',
      render: (row) => (
        <div className="cu-groups-actions" style={{ justifyContent: 'flex-end' }}>
          <Button variant="secondary" size="sm" onClick={() => void handleCopyInviteLink(row.token)}>
            Copy link
          </Button>
          {row.status === 'PENDING' && (isOwner || row.invitedBy === user?.id) && (
            <Button
              variant="danger"
              size="sm"
              disabled={actionBusy}
              onClick={() => void handleCancelInvite(row.id)}
            >
              Revoke
            </Button>
          )}
        </div>
      ),
    },
  ];

  const chatShown = activeTab === 'chat' || activeTab === 'overview' || infoOpen || (activeTab === 'events' && !onOpenEvent);

  const canMemberMedia = isOwner || !isMember || effectivePermissions.allowMemberMedia;
  const canMemberFiles = isOwner || !isMember || effectivePermissions.allowMemberFiles;
  const canMemberVoice = isOwner || !isMember || effectivePermissions.allowMemberVoice;
  const canMemberPolls = isOwner || !isMember || effectivePermissions.allowMemberPolls;
  const chatPhotosEnabled = isFlagOn('FEATURE_CHAT_PHOTOS') && canMemberMedia;
  const chatVideoEnabled = isFlagOn('FEATURE_CHAT_FILES') && canMemberMedia;
  const chatFilesEnabled = isFlagOn('FEATURE_CHAT_FILES') && canMemberFiles;
  const attachItems: MenuItem[] = [
    ...(chatPhotosEnabled && chatVideoEnabled
      ? [{ id: 'chat-media', label: 'Photo / video', icon: 'image' as const }]
      : [
          ...(chatPhotosEnabled ? [{ id: 'chat-photo', label: 'Photo in chat', icon: 'image' as const }] : []),
          ...(chatVideoEnabled ? [{ id: 'chat-video', label: 'Video in chat', icon: 'video' as const }] : []),
        ]),
    ...(chatFilesEnabled ? [{ id: 'file', label: 'File', icon: 'file' as const }] : []),
    { id: 'location', label: 'Location', icon: 'pin', onSelect: () => setLocationModalOpen(true) },
    ...chatFormItems(setForm),
    ...(isFlagOn('FEATURE_POLLS') && canMemberPolls
      ? [{ id: 'poll', label: 'Poll or checklist', icon: 'poll' as const, onSelect: () => setPollModalOpen(true) }]
      : []),
    { id: 'folder', label: 'Create folder', icon: 'archive', onSelect: () => setCreateFolderOpen(true) },
  ];

  const invitesPanel = canManageInvites ? (
        <div className="cu-groups-stack">
          <div className="cu-groups-actions">
            <Button variant="primary" size="sm" onClick={() => setInviteOpen(true)}>
              New invite
            </Button>
          </div>
          {invitesError && (
            <Alert tone="danger" title="Could not load invites">
              {invitesError}
            </Alert>
          )}
          <div className="cu-groups-desktop-table">
            <Table
              columns={inviteColumns}
              rows={invites}
              rowKey={(row) => row.id}
              emptyTitle="No invites sent"
              emptyDescription="Create a shareable link, email, or phone invite to add members."
              caption="Group invites"
            />
          </div>

          <div className="cu-groups-mobile-list" aria-label="Group invites">
            {invites.length === 0 ? (
              <EmptyState
                title="No invites sent"
                description="Create a shareable link, email, or phone invite to add members."
              />
            ) : (
              invites.map((row) => (
                <div key={row.id} className="cu-groups-mobile-card">
                  <div className="cu-groups-mobile-card-head">
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                      <Badge tone="neutral">{row.channel}</Badge>
                      <Badge
                        tone={
                          row.status === 'PENDING'
                            ? 'accent'
                            : row.status === 'ACCEPTED'
                              ? 'success'
                              : 'neutral'
                        }
                      >
                        {row.status}
                      </Badge>
                    </div>
                    <span className="cu-groups-mobile-card-meta">
                      Exp {new Date(row.expiresAt).toLocaleDateString()}
                    </span>
                  </div>
                  {row.inviteeContact && (
                    <div className="cu-groups-mobile-card-meta">{row.inviteeContact}</div>
                  )}
                  <div className="cu-groups-mobile-card-actions">
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => void handleCopyInviteLink(row.token)}
                    >
                      Copy link
                    </Button>
                    {row.status === 'PENDING' && (isOwner || row.invitedBy === user?.id) && (
                      <Button
                        variant="danger"
                        size="sm"
                        disabled={actionBusy}
                        onClick={() => void handleCancelInvite(row.id)}
                      >
                        Revoke
                      </Button>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      ) : (
        <EmptyState
          title="Owner only"
          description="Only the group owner can view and manage group invites."
        />
      );

  function renderSection(tab: GroupTabId, open: GroupDto): ReactNode {
    switch (tab) {
      case 'events':
        return onOpenEvent ? (
          <GroupEventsPanel groupId={open.id} onOpenEvent={onOpenEvent} />
        ) : null;
      case 'expenses':
        return <GroupExpensesPanel groupId={open.id} members={effectiveMembers} />;
      case 'payments':
        return <GroupPaymentsPanel groupId={open.id} members={effectiveMembers} currentUserId={user?.id} />;
      case 'map':
        return open.id === groupId ? <GroupMap groupId={open.id} groupName={open.name} canDeletePins={isOwner} /> : null;
      case 'invites':
        return invitesPanel;
      case 'settings':
        return (
          <GroupSettingsPanel
            group={open}
            members={effectiveMembers}
            memberName={(member) => displayMemberName(member, user)}
            isOwner={isOwner}
            canEditInfo={canEditGroupInfo}
            canInvite={canManageInvites}
            pendingInvites={pendingInvites}
            joinRequests={joinRequests.length}
            photoBusy={photoBusy}
            onChangePhoto={isFlagOn('FEATURE_PROFILE_PHOTO') ? (file) => void handleChangeGroupPhoto(file) : undefined}
            onRemovePhoto={() => void handleRemoveGroupPhoto()}
            onEdit={() => setEditOpen(true)}
            onOpenPermissions={() => openTab('permissions')}
            onOpenMembers={backFromSection}
            onAddMembers={() => setInviteOpen(true)}
            onOpenInvites={() => openTab('invites')}
            onMakeOwner={setConfirmTransferTarget}
            onLeave={() => setConfirmLeaveOpen(true)}
            onDelete={() => setConfirmDeleteOpen(true)}
          />
        );
      case 'permissions':
        return (
          <GroupPermissionsPanel
            key={isOwner ? 'owner' : 'member'}
            client={client}
            groupId={open.id}
            permissions={effectivePermissions}
            canEdit={isOwner}
            onSaved={(updated) => {
              setGroup((prev) => (prev ? { ...prev, permissions: updated } : prev));
              setChatAccessRefreshNonce((n) => n + 1);
            }}
          />
        );
      default:
        return null;
    }
  }

  const pendingInvites = invites.filter((inv) => inv.status === 'PENDING').length;

  const problem = actionError && (
    <div className="cu-group-problem">
      <Alert tone="danger" title="Action failed" onDismiss={() => setActionError(null)}>
        {actionError}
      </Alert>
    </div>
  );

  const page = (
    <div className="cu-group-page">
      <div className={chatShown ? 'cu-group-main cu-group-main-chat' : 'cu-group-main'} inert={infoOpen}>
        {chatShown ? (
          <GroupHeader
            id={group.id}
            name={group.name}
            avatarUrl={group.avatarUrl}
            status={typingStatus ?? membersLabel(group.memberCount, presence)}
            typing={Boolean(typingStatus)}
            infoOpen={infoOpen}
            onBack={onBackToGroups}
            onToggleInfo={() => (infoOpen ? backToChat() : openTab('info'))}
            onSearch={() => setSearchOpen((open) => !open)}
            call={groupCall}
            callPicker={groupCall?.picker}
          />
        ) : (
          <SectionHeader
            title={SECTION_TITLES[activeTab as keyof typeof SECTION_TITLES]}
            groupName={group.name}
            onBack={backFromSection}
          />
        )}

        {!infoOpen && problem}

        {chatShown ? (
          <>
            <LiveShareBar groupId={group.id} onOpen={() => setLocationModalOpen(true)} />
            <GroupChatPanel
              key={group.id}
              groupId={group.id}
              members={effectiveMembers}
              onUnreadChange={(count) => emitGroupListEvent({ type: 'unread', groupId: group.id, count })}
              onLastMessage={(message) => {
                emitGroupListEvent({ type: 'last-message', groupId: group.id, message });
                // Someone who was not called hears of the call only through the chat.
                if (message.type === 'SYSTEM' || message.type === 'CALL') groupCall?.reload();
              }}
              onTypingChange={setTypingTypers}
              attachItems={attachItems}
              searchOpen={searchOpen}
              onCloseSearch={() => setSearchOpen(false)}
              createPollOpen={pollModalOpen}
              onCloseCreatePoll={() => setPollModalOpen(false)}
              canPin={isOwner || Boolean(effectivePermissions.allowMemberPins)}
              canModerateDelete={isOwner}
              canSendVoice={canMemberVoice}
              emptyTop={
                canManageInvites ? (
                  <InvitePeopleCard
                    client={client}
                    groupId={group.id}
                    invites={invites}
                    onCreated={(invite) => setInvites((prev) => [invite, ...prev])}
                    onAddMembers={() => setInviteOpen(true)}
                  />
                ) : undefined
              }
              onOpenEvent={onOpenEvent}
              onOpenLocation={() => setLocationModalOpen(true)}
              refreshSignal={locationRefreshNonce + chatAccessRefreshNonce}
            />
          </>
        ) : (
          <div className="cu-page-scroll">
            <div className="cu-page-inner">
              {activeTab === 'expenses' || activeTab === 'settings' || activeTab === 'permissions' ? (
                renderSection(activeTab, group)
              ) : (
                <Card key={`${group.id}-${activeTab}`}>{renderSection(activeTab, group)}</Card>
              )}
            </div>
          </div>
        )}
      </div>

      {infoOpen && (
        <GroupInfoPanel
          group={group}
          members={effectiveMembers}
          memberName={(member) => displayMemberName(member, user)}
          currentUserId={user?.id}
          isOwner={isOwner}
          canManage={isOwner}
          canEditInfo={canEditGroupInfo}
          canInvite={canManageInvites}
          problem={problem}
          presence={presence}
          pendingInvites={pendingInvites}
          onClose={backToChat}
          onSearch={() => {
            openTab('chat');
            setSearchOpen(true);
          }}
          onOpenSection={(tab) => openTab(tab)}
          onOpenPhotos={onOpenPhotos}
          onOpenVideos={onOpenVideos}
          onOpenFolders={onOpenFolders}
          onEdit={() => setEditOpen(true)}
          onInvite={() => setInviteOpen(true)}
          onLeave={() => setConfirmLeaveOpen(true)}
          onDelete={() => setConfirmDeleteOpen(true)}
          photoBusy={photoBusy}
          onChangePhoto={(file) => void handleChangeGroupPhoto(file)}
          onRemovePhoto={() => void handleRemoveGroupPhoto()}
          settings={groupSettings.get(group.id)}
          onChangeSettings={
            isFlagOn('FEATURE_GROUP_MUTE_ARCHIVE')
              ? (change) => {
                  setActionError(null);
                  changeGroupSettings(group.id, change).catch((err) =>
                    setActionError(formatApiErrorMessage(err, 'Could not change this group.')),
                  );
                }
              : undefined
          }
          onSelectMember={setSelectedMember}
          onMakeOwner={setConfirmTransferTarget}
          onRemoveMember={setConfirmRemoveTarget}
          onMuteMember={(target) => {
            setMuteDurationChoice('3600');
            setMuteTarget(target);
          }}
          onUnmuteMember={(targetId) => void handleUnmuteMember(targetId)}
          onBanMember={(targetId) => setConfirmBanTarget({ userId: targetId, reason: '' })}
          onUnbanMember={(targetId) => void handleUnbanMember(targetId)}
          bans={bans}
          joinRequests={joinRequests}
          onApproveJoinRequest={(reqId) => void handleApproveJoinRequest(reqId)}
          onRejectJoinRequest={(reqId) => void handleRejectJoinRequest(reqId)}
          permissions={group.permissions}
          onOpenGroupSettings={() => openTab('settings')}
        />
      )}

      <ChatForms form={form} groupId={group.id} members={effectiveMembers} onChange={setForm} />

      <CreateFolderModal
        open={createFolderOpen}
        groupId={group.id}
        onClose={() => setCreateFolderOpen(false)}
        onCreated={() => onOpenFolders()}
      />

      <GroupFormModal
        open={editOpen}
        onClose={() => setEditOpen(false)}
        client={client}
        mode="edit"
        initialGroup={group}
        onSaved={(updated) => {
          setGroup(updated);
          emitGroupListEvent({ type: 'groups-changed' });
        }}
      />

      <InviteSheetModal
        open={inviteOpen}
        onClose={() => setInviteOpen(false)}
        client={client}
        groupId={group.id}
        groupName={group.name}
        onCreated={(invite) => setInvites((prev) => [invite, ...prev])}
      />

      <Modal
        open={confirmDeleteOpen}
        onClose={() => setConfirmDeleteOpen(false)}
        title="Delete group"
        subtitle={`Permanently delete "${group.name}"?`}
        footer={
          <>
            <Button
              variant="secondary"
              onClick={() => setConfirmDeleteOpen(false)}
              disabled={actionBusy}
            >
              Cancel
            </Button>
            <Button
              variant="danger"
              loading={actionBusy}
              onClick={() => void handleDeleteGroup()}
            >
              Delete group
            </Button>
          </>
        }
      >
        <p className="cu-groups-desc">
          All memberships, pending invites, active group shares, and related group media or
          scheduled events will be cleaned up. This action cannot be undone.
        </p>
      </Modal>

      <Modal
        open={confirmLeaveOpen}
        onClose={() => setConfirmLeaveOpen(false)}
        title="Leave group"
        subtitle={
          isOwner
            ? 'Owners must transfer ownership to another member before leaving.'
            : `Leave "${group.name}"? You will need a new invite to rejoin.`
        }
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirmLeaveOpen(false)} disabled={actionBusy}>
              Cancel
            </Button>
            <Button variant="danger" loading={actionBusy} onClick={() => void handleLeaveGroup()}>
              Leave group
            </Button>
          </>
        }
      >
        <p className="cu-groups-desc">
          {isOwner
            ? 'Open the menu next to a member in the group info, and choose "Make owner" first.'
            : 'Your membership will be removed immediately.'}
        </p>
      </Modal>

      <Modal
        open={Boolean(confirmTransferTarget)}
        onClose={() => setConfirmTransferTarget(null)}
        title="Transfer group ownership"
        subtitle="Ownership transfer is atomic and cannot be undone without the new owner."
        footer={
          <>
            <Button
              variant="secondary"
              onClick={() => setConfirmTransferTarget(null)}
              disabled={actionBusy}
            >
              Cancel
            </Button>
            <Button
              variant="primary"
              loading={actionBusy}
              onClick={() => {
                if (confirmTransferTarget) {
                  void handleTransferOwnership(confirmTransferTarget);
                }
              }}
            >
              Confirm transfer
            </Button>
          </>
        }
      >
        <p className="cu-groups-desc">
          New owner:{' '}
          <strong>
            {(() => {
              const target = effectiveMembers.find((member) => member.userId === confirmTransferTarget);
              return target ? displayMemberName(target, user) : 'Selected member';
            })()}
          </strong>
        </p>
      </Modal>

      <Modal
        open={Boolean(confirmRemoveTarget)}
        onClose={() => setConfirmRemoveTarget(null)}
        title="Remove member"
        subtitle="The selected member will be removed from the group immediately."
        footer={
          <>
            <Button
              variant="secondary"
              onClick={() => setConfirmRemoveTarget(null)}
              disabled={actionBusy}
            >
              Cancel
            </Button>
            <Button
              variant="danger"
              loading={actionBusy}
              onClick={() => {
                if (confirmRemoveTarget) {
                  void handleRemoveMember(confirmRemoveTarget);
                }
              }}
            >
              Remove member
            </Button>
          </>
        }
      >
        <p className="cu-groups-desc">
          Target member:{' '}
          <strong>
            {(() => {
              const target = effectiveMembers.find((member) => member.userId === confirmRemoveTarget);
              return target ? displayMemberName(target, user) : 'Selected member';
            })()}
          </strong>
        </p>
      </Modal>

      <Modal
        open={Boolean(muteTarget)}
        onClose={() => setMuteTarget(null)}
        title="Mute member in chat"
        subtitle="Select how long this member cannot send messages."
        footer={
          <>
            <Button variant="secondary" onClick={() => setMuteTarget(null)} disabled={actionBusy}>
              Cancel
            </Button>
            <Button variant="primary" loading={actionBusy} onClick={() => void handleMuteMember()}>
              Mute member
            </Button>
          </>
        }
      >
        <div className="cu-groups-stack">
          <p className="cu-groups-desc">
            Member:{' '}
            <strong>{muteTarget ? displayMemberName(muteTarget, user) : 'Selected member'}</strong>
          </p>
          <div role="radiogroup" aria-label="Mute duration">
            {[
              { value: '3600', label: '1 hour' },
              { value: '86400', label: '24 hours' },
              { value: '604800', label: '7 days' },
              { value: 'PERMANENT', label: 'Permanent' },
            ].map((opt) => (
              <label key={opt.value} className="cu-settings-choice">
                <input
                  type="radio"
                  name="mute-duration"
                  checked={muteDurationChoice === opt.value}
                  onChange={() => setMuteDurationChoice(opt.value)}
                />
                <span>{opt.label}</span>
              </label>
            ))}
          </div>
        </div>
      </Modal>

      <Modal
        open={Boolean(confirmBanTarget)}
        onClose={() => setConfirmBanTarget(null)}
        title="Ban member"
        subtitle="This user will be removed and prevented from rejoining via any invite until unbanned."
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirmBanTarget(null)} disabled={actionBusy}>
              Cancel
            </Button>
            <Button variant="danger" loading={actionBusy} onClick={() => void handleBanMember()}>
              Ban member
            </Button>
          </>
        }
      >
        <div className="cu-groups-stack">
          <p className="cu-groups-desc">
            Target user:{' '}
            <strong>
              {(() => {
                const target = effectiveMembers.find((m) => m.userId === confirmBanTarget?.userId);
                return target ? displayMemberName(target, user) : 'Selected user';
              })()}
            </strong>
          </p>
          <Input
            label="Reason (optional)"
            placeholder="Reason for ban..."
            value={confirmBanTarget?.reason ?? ''}
            onChange={(e) =>
              setConfirmBanTarget((prev) => (prev ? { ...prev, reason: e.target.value } : prev))
            }
          />
        </div>
      </Modal>

      <MemberProfileModal
        member={
          selectedMember
            ? ({
                userId: selectedMember.userId,
                displayName: displayMemberName(selectedMember, user),
                role: selectedMember.role,
                subtitle: presenceLabel(presence.get(selectedMember.userId)),
                avatarUrl: selectedMember.avatarUrl,
                online: presence.get(selectedMember.userId)?.online,
              } satisfies ProfileSubject)
            : null
        }
        onClose={() => setSelectedMember(null)}
      />

      <LocationModal
        open={locationModalOpen}
        groupId={group.id}
        onClose={() => setLocationModalOpen(false)}
        onSent={() => {
          setLocationRefreshNonce((n) => n + 1);
          if (!chatShown) openTab('chat');
        }}
      />
    </div>
  );
  return <MemberPhotosContext value={photos}>{page}</MemberPhotosContext>;
}
