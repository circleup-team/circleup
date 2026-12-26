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
import { MemberPhotosContext, memberPhotos } from '../../shared/photos/index.ts';
import { MemberProfileModal, type ProfileSubject } from '../blocks/index.ts';
import { GroupMap } from '../location/GroupMap.tsx';
import { LiveShareBar, LocationModal } from '../location/LocationModal.tsx';
import { DirectCallButtons } from '../calls/DirectCallButtons.tsx';
import { DirectChatButton } from '../chat/DirectChatButton.tsx';
import { useGroupCall } from '../calls/useGroupCall.ts';
import { GroupExpensesPanel } from '../expenses/GroupExpensesPanel.tsx';
import { GroupPaymentsPanel } from '../payments/GroupPaymentsPanel.tsx';
import { GroupEventsPanel } from '../events/GroupEventsPanel.tsx';
import { typingLabel } from '../chat/chatLogic.ts';
import { membersLabel, presenceLabel } from '../chat/presence.ts';
import { useGroupPresence } from '../chat/useGroupPresence.ts';
import { GroupChatPanel } from '../chat/GroupChatPanel.tsx';
import { createChatClient } from '../chat/chatClient.ts';
import { ChatForms } from '../chat/ChatForms.tsx';
import { chatFormItems, type ChatForm } from '../chat/chatFormItems.ts';
import { directChatPath } from '../chat/directChatNavigation.ts';
import { SharedMedia } from '../chat/SharedMedia.tsx';
import { GroupFormModal } from './GroupFormModal.tsx';
import { GroupHeader, SectionHeader } from './GroupHeader.tsx';
import { GroupInfoPanel } from './GroupInfoPanel.tsx';
import { emitGroupListEvent } from './groupListEvents.ts';
import { createGroupsClient } from './groupsClient.ts';
import { tabAfterRouteChange, type GroupTabId } from './groupTabs.ts';
import { useGroupSettings } from './useGroupSettings.ts';
import { InviteSheetModal } from './InviteSheetModal.tsx';
import type { GroupDto, GroupMemberDto, InviteDto } from './types.ts';
import { buildInviteShareUrl, formatApiErrorMessage, isValidUuid } from './validation.ts';
import './groups.css';
import './groupPage.css';

export interface GroupHomePageProps {
  groupId: string;
  onBackToGroups: () => void;
  /** Opens an event of the group; the Events tab is shown only when set. */
  onOpenEvent?: (eventId: string) => void;
  /** The tab of the current route; {@code /groups/:groupId/chat} opens the Chat tab. */
  initialTab?: GroupTabId;
  /** Called when the user picks a tab, so the route can follow it. */
  onTabChange?: (tab: GroupTabId) => void;
  /** Opens the group's photo albums. */
  onOpenPhotos: () => void;
}

const SECTION_TITLES: Record<Exclude<GroupTabId, 'overview' | 'chat'>, string> = {
  events: 'Events',
  expenses: 'Expenses',
  payments: 'Payments',
  map: 'Map',
  members: 'Members',
  invites: 'Invites',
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
  initialTab = 'overview',
  onTabChange,
  onOpenPhotos,
}: GroupHomePageProps) {
  const { authorizedFetch, apiBaseUrl, user } = useAuth();
  const { showToast } = useToast();
  const client = useMemo(
    () => createGroupsClient(authorizedFetch, apiBaseUrl),
    [authorizedFetch, apiBaseUrl],
  );

  const navigate = useOptionalRouter()?.navigate;

  const { settings: groupSettings, change: changeGroupSettings } = useGroupSettings(client);

  const [group, setGroup] = useState<GroupDto | null>(null);
  const [members, setMembers] = useState<GroupMemberDto[]>([]);
  const [invites, setInvites] = useState<InviteDto[]>([]);
  const [invitesError, setInvitesError] = useState<string | null>(null);
  const [pollModalOpen, setPollModalOpen] = useState(false);
  const [locationModalOpen, setLocationModalOpen] = useState(false);
  const [locationRefreshNonce, setLocationRefreshNonce] = useState(0);
  const [activeTab, setActiveTab] = useState<GroupTabId>(initialTab);
  // Both group routes keep this page mounted, so follow the route when it changes ("Open chat").
  const [routeTab, setRouteTab] = useState<GroupTabId>(initialTab);
  if (routeTab !== initialTab) {
    setRouteTab(initialTab);
    setActiveTab(tabAfterRouteChange(initialTab, activeTab));
  }
  // /groups/:groupId opens the chat with the group's info beside it.
  const [infoOpen, setInfoOpen] = useState(initialTab === 'overview');
  const [searchOpen, setSearchOpen] = useState(false);
  const presence = useGroupPresence(groupId);
  const groupCall = useGroupCall(groupId);
  const [typingNames, setTypingNames] = useState<string[]>([]);
  // The paperclip's form that is open over the chat.
  const [form, setForm] = useState<ChatForm | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionBusy, setActionBusy] = useState(false);

  const [editOpen, setEditOpen] = useState(false);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [manualUserId, setManualUserId] = useState('');
  const [manualError, setManualError] = useState<string | null>(null);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [confirmLeaveOpen, setConfirmLeaveOpen] = useState(false);
  const [confirmTransferTarget, setConfirmTransferTarget] = useState<string | null>(null);
  const [confirmRemoveTarget, setConfirmRemoveTarget] = useState<string | null>(null);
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

        const myRole = loadedMembers.find((member) => member.userId === currentUserId)?.role;
        const canViewInvites =
          Boolean(currentUserId) &&
          (currentUserId === loadedGroup.ownerId || myRole === 'OWNER' || myRole === 'ADMIN');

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
    setInfoOpen(false);
    setActiveTab(tab);
    onTabChange?.(tab);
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
  const canManageMembers = isOwner || myMembership?.role === 'ADMIN';
  const canManageInvites = isOwner || myMembership?.role === 'ADMIN';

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
        showToast({
          tone: 'success',
          title: 'Invite link copied',
          message: 'Share link copied to clipboard.',
        });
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

  const memberColumns: TableColumn<GroupMemberDto>[] = [
    {
      key: 'member',
      header: 'Member',
      render: (row) => (
        <button
          type="button"
          className="cu-member-row-btn"
          onClick={() => setSelectedMember(row)}
        >
          <div>
            {displayMemberName(row, user)}
            <span className="cu-member-seen">{presenceLabel(presence.get(row.userId))}</span>
          </div>
        </button>
      ),
    },
    {
      key: 'role',
      header: 'Role',
      render: (row) => (
        <Badge tone={row.role === 'OWNER' ? 'accent' : row.role === 'ADMIN' ? 'warning' : 'neutral'}>
          {row.role}
        </Badge>
      ),
    },
    {
      key: 'joinedAt',
      header: 'Joined',
      render: (row) => (row.joinedAt ? new Date(row.joinedAt).toLocaleDateString() : '—'),
    },
    {
      key: 'actions',
      header: 'Actions',
      align: 'right',
      render: (row) => {
        const isRowOwner = row.role === 'OWNER' || row.userId === group.ownerId;
        const isSelf = row.userId === user?.id;
        return (
          <div className="cu-groups-actions" style={{ justifyContent: 'flex-end' }}>
            <DirectChatButton
              targetUserId={row.userId}
              displayName={displayMemberName(row, user)}
              compact
            />
            <DirectCallButtons
              targetUserId={row.userId}
              displayName={displayMemberName(row, user)}
              compact
            />
            {isOwner && !isRowOwner && (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setConfirmTransferTarget(row.userId)}
              >
                Make owner
              </Button>
            )}
            {canManageMembers && !isRowOwner && !isSelf && (
              <Button
                variant="danger"
                size="sm"
                onClick={() => setConfirmRemoveTarget(row.userId)}
              >
                Remove
              </Button>
            )}
            {isSelf && !isRowOwner && (
              <Button variant="secondary" size="sm" onClick={() => setConfirmLeaveOpen(true)}>
                Leave
              </Button>
            )}
          </div>
        );
      },
    },
  ];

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
          {row.status === 'PENDING' && (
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

  const chatShown = activeTab === 'chat' || activeTab === 'overview' || (activeTab === 'events' && !onOpenEvent);

  const attachItems: MenuItem[] = [
    { id: 'photo', label: 'Photo to album', icon: 'image', onSelect: onOpenPhotos },
    ...(isFlagOn('FEATURE_CHAT_PHOTOS') ? [{ id: 'chat-photo', label: 'Photo in chat', icon: 'image' as const }] : []),
    ...(isFlagOn('FEATURE_CHAT_FILES') ? [{ id: 'file', label: 'File', icon: 'file' as const }] : []),
    { id: 'location', label: 'Location', icon: 'pin', onSelect: () => setLocationModalOpen(true) },
    ...chatFormItems(setForm),
    ...(isFlagOn('FEATURE_POLLS')
      ? [{ id: 'poll', label: 'Poll or checklist', icon: 'poll' as const, onSelect: () => setPollModalOpen(true) }]
      : []),
  ];

  const membersPanel = (
        <div className="cu-groups-stack">
          <div className="cu-groups-desktop-table">
            <Table
              columns={memberColumns}
              rows={effectiveMembers}
              rowKey={(row) => row.userId}
              caption="Group members"
            />
          </div>

          <div className="cu-groups-mobile-list" aria-label="Group members">
            {effectiveMembers.map((row) => {
              const isRowOwner = row.role === 'OWNER' || row.userId === group.ownerId;
              const isSelf = row.userId === user?.id;
              return (
                <div key={row.userId} className="cu-groups-mobile-card">
                  <div className="cu-groups-mobile-card-head">
                    <button
                      type="button"
                      className="cu-member-row-btn"
                      style={{ minWidth: 0 }}
                      onClick={() => setSelectedMember(row)}
                    >
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontWeight: 600, color: 'var(--text-h)' }}>
                          {displayMemberName(row, user)}
                        </div>
                        <span className="cu-member-seen">{presenceLabel(presence.get(row.userId))}</span>
                      </div>
                    </button>
                    <Badge
                      tone={
                        row.role === 'OWNER'
                          ? 'accent'
                          : row.role === 'ADMIN'
                            ? 'warning'
                            : 'neutral'
                      }
                    >
                      {row.role}
                    </Badge>
                  </div>
                  <div className="cu-groups-mobile-card-meta">
                    Joined {row.joinedAt ? new Date(row.joinedAt).toLocaleDateString() : '—'}
                  </div>
                  {((isOwner || canManageMembers || isSelf) && !isRowOwner) || !isSelf ? (
                    <div className="cu-groups-mobile-card-actions">
                      <DirectChatButton
                        targetUserId={row.userId}
                        displayName={displayMemberName(row, user)}
                      />
                      <DirectCallButtons
                        targetUserId={row.userId}
                        displayName={displayMemberName(row, user)}
                      />
                      {isOwner && !isRowOwner && (
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => setConfirmTransferTarget(row.userId)}
                        >
                          Make owner
                        </Button>
                      )}
                      {canManageMembers && !isRowOwner && !isSelf && (
                        <Button
                          variant="danger"
                          size="sm"
                          onClick={() => setConfirmRemoveTarget(row.userId)}
                        >
                          Remove
                        </Button>
                      )}
                      {isSelf && !isRowOwner && (
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => setConfirmLeaveOpen(true)}
                        >
                          Leave
                        </Button>
                      )}
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>

          {canManageMembers && (
            <div className="cu-groups-member-form">
              <div className="cu-groups-member-form-field">
                <Input
                  label="Manage member by user ID"
                  placeholder="Paste member UUID to remove or transfer ownership"
                  value={manualUserId}
                  error={manualError ?? undefined}
                  onChange={(e) => {
                    setManualUserId(e.target.value);
                    setManualError(null);
                  }}
                />
              </div>
              {isOwner && (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    if (!isValidUuid(manualUserId)) {
                      setManualError('Enter a valid member UUID.');
                      return;
                    }
                    setConfirmTransferTarget(manualUserId.trim());
                  }}
                >
                  Transfer ownership
                </Button>
              )}
              <Button
                variant="danger"
                size="sm"
                onClick={() => {
                  if (!isValidUuid(manualUserId)) {
                    setManualError('Enter a valid member UUID.');
                    return;
                  }
                  setConfirmRemoveTarget(manualUserId.trim());
                }}
              >
                Remove member
              </Button>
            </div>
          )}
        </div>
  );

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
                    {row.status === 'PENDING' && (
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
          title="Owner or admin required"
          description="Only group owners and admins can view and manage group invites."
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
        return open.id === groupId ? <GroupMap groupId={open.id} groupName={open.name} /> : null;
      case 'members':
        return membersPanel;
      case 'invites':
        return invitesPanel;
      default:
        return null;
    }
  }

  const page = (
    <div className={['cu-group-page', infoOpen ? 'cu-group-page-info' : ''].filter(Boolean).join(' ')}>
      <div className={chatShown ? 'cu-group-main cu-group-main-chat' : 'cu-group-main'}>
        {chatShown ? (
          <GroupHeader
            id={group.id}
            name={group.name}
            status={
              typingLabel(typingNames) ?? membersLabel(group.memberCount, presence)
            }
            infoOpen={infoOpen}
            onBack={onBackToGroups}
            onToggleInfo={() => setInfoOpen((open) => !open)}
            onSearch={() => setSearchOpen((open) => !open)}
            call={groupCall}
            callPicker={groupCall?.picker}
          />
        ) : (
          <SectionHeader
            title={SECTION_TITLES[activeTab as keyof typeof SECTION_TITLES]}
            groupName={group.name}
            onBack={() => openTab('chat')}
          />
        )}

        {actionError && (
          <div className="cu-group-problem">
            <Alert tone="danger" title="Action failed" onDismiss={() => setActionError(null)}>
              {actionError}
            </Alert>
          </div>
        )}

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
              onTypingChange={setTypingNames}
              attachItems={attachItems}
              searchOpen={searchOpen}
              onCloseSearch={() => setSearchOpen(false)}
              createPollOpen={pollModalOpen}
              onCloseCreatePoll={() => setPollModalOpen(false)}
              canPin={canManageInvites}
              onSettleUp={(payeeId) => setForm({ kind: 'payment', settleWith: payeeId })}
              onOpenEvent={onOpenEvent}
              onOpenLocation={() => setLocationModalOpen(true)}
              refreshSignal={locationRefreshNonce}
            />
          </>
        ) : (
          <div className="cu-page-scroll">
            <div className="cu-page-inner">
              <Card key={`${group.id}-${activeTab}`}>{renderSection(activeTab, group)}</Card>
            </div>
          </div>
        )}
      </div>

      {infoOpen && (
        <GroupInfoPanel
          group={group}
          members={effectiveMembers}
          memberName={(member) => displayMemberName(member, user)}
          myRole={isOwner ? 'Owner' : (myMembership?.role ?? 'Member')}
          isOwner={isOwner}
          canManageInvites={canManageInvites}
          presence={presence}
          pendingInvites={invites.filter((inv) => inv.status === 'PENDING').length}
          onClose={() => setInfoOpen(false)}
          onOpenSection={(tab) => openTab(tab)}
          onOpenPhotos={onOpenPhotos}
          onEdit={() => setEditOpen(true)}
          onInvite={() => setInviteOpen(true)}
          onLeave={() => setConfirmLeaveOpen(true)}
          onDelete={() => setConfirmDeleteOpen(true)}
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
          sharedMedia={isFlagOn('FEATURE_SHARED_MEDIA') ? <SharedMedia conversationId={group.id} /> : undefined}
        />
      )}

      <ChatForms form={form} groupId={group.id} members={effectiveMembers} onChange={setForm} />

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
            ? 'Open Members in the group info, and click "Make owner" first.'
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
