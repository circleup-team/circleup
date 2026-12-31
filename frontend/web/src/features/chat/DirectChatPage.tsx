import { useCallback, useEffect, useMemo, useState } from 'react';
import { useOptionalRouter } from '../../app/routerContext.ts';
import {
  Alert,
  Button,
  Card,
  type MenuItem,
  Spinner,
  useToast,
} from '../../components/ui/index.ts';
import { useAuth } from '../../shared/auth/index.ts';
import { isFlagOn } from '../../shared/flags/index.ts';
import { startOrOpenDirectCall, useOptionalCalls } from '../calls/callsContext.ts';
import { useCallEntry } from '../calls/useCallEntry.ts';
import type { CallType } from '../calls/types.ts';
import { GroupEventsPanel } from '../events/GroupEventsPanel.tsx';
import { eventPath } from '../events/eventLogic.ts';
import { GroupExpensesPanel } from '../expenses/GroupExpensesPanel.tsx';
import { LiveShareBar, LocationModal } from '../location/LocationModal.tsx';
import { GroupMap } from '../location/GroupMap.tsx';
import { GroupPaymentsPanel } from '../payments/GroupPaymentsPanel.tsx';
import { FriendRefusal } from '../friends/FriendRefusal.tsx';
import { useFriends } from '../friends/friendsContext.ts';
import { useFriendAccess } from '../friends/useFriendAccess.ts';
import { SectionHeader } from '../groups/GroupHeader.tsx';
import { emitGroupListEvent } from '../groups/groupListEvents.ts';
import { createGroupsClient } from '../groups/groupsClient.ts';
import type { ContactDto } from '../groups/types.ts';
import { formatApiErrorMessage } from '../groups/validation.ts';
import { createChatClient } from './chatClient.ts';
import { ChatForms } from './ChatForms.tsx';
import { chatFormItems, type ChatForm } from './chatFormItems.ts';
import { typingLabel, type TypingParticipant } from './chatLogic.ts';
import { directChatPath, type DirectChatView } from './directChatNavigation.ts';
import { DirectHeader } from './DirectHeader.tsx';
import { DirectProfile } from './DirectProfile.tsx';
import { GroupChatPanel, type ChatMember } from './GroupChatPanel.tsx';
import { presenceLabel } from './presence.ts';
import type { DirectChatDto } from './types.ts';
import { useGroupPresence } from './useGroupPresence.ts';
import '../groups/groupPage.css';
import '../calls/calls.css';
import './chat.css';

export interface DirectChatPageProps {
  conversationId: string;
  onBackToGroups: () => void;
  /** What of the conversation is open; each has a path of its own, so Back leads to the chat. */
  view?: DirectChatView;
  onNavigate?: (path: string) => void;
}

const SECTION_TITLES = { expenses: 'Expenses', payments: 'Payments', events: 'Events', map: 'Map' } as const;

const DEFAULT_BLOCKED_NOTE =
  'You can still read the chat, but new messages cannot be sent in this conversation.';

export function DirectChatPage({
  conversationId,
  onBackToGroups,
  view = 'chat',
  onNavigate,
}: DirectChatPageProps) {
  const { authorizedFetch, apiBaseUrl, user } = useAuth();
  const { showToast } = useToast();
  const router = useOptionalRouter();
  const calls = useOptionalCalls();
  const callEntry = useCallEntry();
  const chatClient = useMemo(
    () => createChatClient(authorizedFetch, apiBaseUrl),
    [authorizedFetch, apiBaseUrl],
  );
  const groupsClient = useMemo(
    () => createGroupsClient(authorizedFetch, apiBaseUrl),
    [authorizedFetch, apiBaseUrl],
  );

  const [directChat, setDirectChat] = useState<DirectChatDto | null>(null);
  const [contacts, setContacts] = useState<ContactDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [form, setForm] = useState<ChatForm | null>(null);
  const [pollOpen, setPollOpen] = useState(false);
  const [locationOpen, setLocationOpen] = useState(false);
  const [locationsSent, setLocationsSent] = useState(0);
  const [typingTypers, setTypingTypers] = useState<readonly TypingParticipant[]>([]);
  const [callingType, setCallingType] = useState<CallType | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);

  const presence = useGroupPresence(conversationId);
  const { version: friendsVersion, changed: friendsChanged } = useFriends();
  const peerIds = useMemo(() => (directChat ? [directChat.peerUserId] : []), [directChat]);
  const access = useFriendAccess(peerIds).access.get(directChat?.peerUserId ?? '');

  const refreshDirectChat = useCallback(() => {
    setReloadNonce((n) => n + 1);
  }, []);

  useEffect(() => {
    let cancelled = false;
    const loadingChat = chatClient.getDirectChat(conversationId);
    Promise.all([
      loadingChat,
      loadingChat.then((chat) => groupsClient.listContacts([chat.peerUserId])).catch(() => [] as ContactDto[]),
    ])
      .then(([loadedChat, loadedContacts]) => {
        if (cancelled) return;
        setDirectChat(loadedChat);
        setContacts(loadedContacts);
        setError(null);
      })
      .catch((err) => {
        if (!cancelled) {
          setError(formatApiErrorMessage(err, 'Unable to load this direct chat.'));
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // Becoming friends or being blocked changes whether I can write.
  }, [chatClient, groupsClient, conversationId, reloadNonce, friendsVersion]);

  const contact = useMemo(
    () => contacts.find((item) => item.userId === directChat?.peerUserId) ?? null,
    [contacts, directChat],
  );
  const peerName = contact?.displayName ?? 'Direct chat';
  const peerPresence = directChat?.canSend ? presence.get(directChat.peerUserId) : undefined;
  const typingStatus = directChat?.canSend ? typingLabel(typingTypers) : null;
  const statusText = useMemo(() => {
    if (typingStatus) return typingStatus;
    if (directChat && !directChat.canSend) return 'Read only';
    return (
      presenceLabel(peerPresence) ??
      contact?.primarySharedGroupName ??
      'Direct chat'
    );
  }, [contact?.primarySharedGroupName, directChat, peerPresence, typingStatus]);

  const members = useMemo<ChatMember[]>(() => {
    const list: ChatMember[] = [];
    if (user) list.push({ userId: user.id, displayName: `${user.name} (You)` });
    if (directChat) list.push({ userId: directChat.peerUserId, displayName: peerName });
    return list;
  }, [directChat, peerName, user]);

  const attachItems = useMemo<MenuItem[]>(() => {
    const items: MenuItem[] = [];
    const chatPhotosEnabled = isFlagOn('FEATURE_CHAT_PHOTOS');
    const chatFilesEnabled = isFlagOn('FEATURE_CHAT_FILES');
    if (chatPhotosEnabled && chatFilesEnabled) {
      items.push({ id: 'chat-media', label: 'Photo / video', icon: 'image' });
    } else {
      if (chatPhotosEnabled) {
        items.push({ id: 'chat-photo', label: 'Photo in chat', icon: 'image' });
      }
      if (chatFilesEnabled) {
        items.push({ id: 'chat-video', label: 'Video in chat', icon: 'video' });
      }
    }
    if (chatFilesEnabled) {
      items.push({ id: 'file', label: 'File', icon: 'file' });
    }
    if (isFlagOn('FEATURE_DIRECT_CARDS')) {
      items.push({ id: 'location', label: 'Location', icon: 'pin', onSelect: () => setLocationOpen(true) });
      items.push(...chatFormItems(setForm));
      if (isFlagOn('FEATURE_POLLS')) {
        items.push({ id: 'poll', label: 'Poll or checklist', icon: 'poll', onSelect: () => setPollOpen(true) });
      }
    }
    return items;
  }, []);

  const openView = (next: DirectChatView) => onNavigate?.(directChatPath(conversationId, next));

  function backToChat() {
    const chatPath = directChatPath(conversationId, 'chat');
    if (router) {
      router.back(chatPath, {
        onlyIfFrom: (from) => from === chatPath || from === '/groups',
      });
    } else {
      openView('chat');
    }
  }

  function backToInfo() {
    const infoPath = directChatPath(conversationId, 'info');
    if (router) router.back(infoPath, { onlyIfFrom: infoPath });
    else openView('info');
  }

  async function toggleMute() {
    if (!directChat) return;
    try {
      setDirectChat(await chatClient.setDirectChatMuted(conversationId, !directChat.muted));
      emitGroupListEvent({ type: 'groups-changed' });
    } catch (err) {
      showToast({
        tone: 'danger',
        title: 'Could not change notifications',
        message: formatApiErrorMessage(err, 'Try again.'),
      });
    }
  }

  async function handleStartCall(type: CallType) {
    if (!calls || !directChat || callingType !== null) return;
    if (callEntry.inCall) {
      callEntry.returnToCall();
      return;
    }
    setCallingType(type);
    try {
      await startOrOpenDirectCall(calls, directChat.peerUserId, type, directChat.conversationId);
    } catch (err) {
      showToast({
        tone: 'danger',
        title: 'Could not start call',
        message: formatApiErrorMessage(err, 'Unable to start the direct call.'),
      });
      friendsChanged(); // They may no longer accept calls from me.
    } finally {
      setCallingType(null);
    }
  }

  if (loading) {
    return (
      <div className="cu-page-scroll">
        <Card>
          <Spinner size="md" label="Loading direct chat..." />
        </Card>
      </div>
    );
  }

  if (error || !directChat) {
    return (
      <div className="cu-page-scroll">
        <Card
          title="Direct chat unavailable"
          actions={
            <div className="cu-groups-actions">
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  setLoading(true);
                  setError(null);
                  refreshDirectChat();
                }}
              >
                Retry
              </Button>
              <Button variant="secondary" size="sm" onClick={onBackToGroups}>
                Back to chats
              </Button>
            </div>
          }
        >
          <Alert tone="danger" title="Could not open direct chat">
            {error ?? 'Direct chat not found.'}
          </Alert>
        </Card>
      </div>
    );
  }

  const locationsAvailable = directChat.canSend && isFlagOn('FEATURE_DIRECT_CARDS');
  const directCallsAvailable = Boolean(calls && isFlagOn('FEATURE_DIRECT_CALLS'));
  const canCall = access?.canCall ?? directChat.canSend;
  const friendsOnly = directChat.readOnlyCode === 'DM_NOT_ALLOWED';
  const readOnlyReason = directChat.canSend
    ? null
    : (directChat.readOnlyReason?.trim() || DEFAULT_BLOCKED_NOTE);

  if (view === 'info') {
    return (
      <DirectProfile
        chat={directChat}
        name={peerName}
        status={directChat.canSend ? statusText : 'Messaging unavailable'}
        online={peerPresence?.online}
        contact={contact}
        callingType={callingType}
        onCall={directCallsAvailable ? (type) => void handleStartCall(type) : undefined}
        inCall={callEntry.inCall}
        onReturnToCall={callEntry.returnToCall}
        access={access}
        onBack={backToChat}
        onOpenChat={() => openView('chat')}
        onOpenSection={
          isFlagOn('FEATURE_DIRECT_CARDS')
            ? (section) => openView(section === 'photos' ? 'media' : section)
            : undefined
        }
        onOpenGroup={(groupId) => onNavigate?.(`/groups/${encodeURIComponent(groupId)}/chat`)}
        onToggleMute={isFlagOn('FEATURE_DIRECT_CHAT_MUTE') ? toggleMute : undefined}
        onBlockedChange={() => {
          refreshDirectChat();
          emitGroupListEvent({ type: 'groups-changed' });
        }}
      />
    );
  }

  if (view !== 'chat' && view !== 'media' && view !== 'videos' && view !== 'folders') {
    return (
      <div className="cu-group-page">
        <div className="cu-group-main">
          <SectionHeader
            title={SECTION_TITLES[view]}
            groupName={peerName}
            onBack={backToInfo}
          />
          <div className="cu-page-scroll">
            <div className="cu-page-inner">
              {view === 'expenses' ? (
                <GroupExpensesPanel groupId={conversationId} members={members} />
              ) : (
                <Card>
                  {view === 'events' && (
                    <GroupEventsPanel
                      groupId={conversationId}
                      onOpenEvent={(eventId) => onNavigate?.(eventPath(eventId))}
                    />
                  )}
                  {view === 'payments' && (
                    <GroupPaymentsPanel groupId={conversationId} members={members} currentUserId={user?.id} />
                  )}
                  {view === 'map' && <GroupMap groupId={conversationId} groupName={peerName} />}
                </Card>
              )}
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="cu-group-page">
      <div className="cu-group-main cu-group-main-chat">
        <DirectHeader
          userId={directChat.peerUserId}
          name={peerName}
          status={statusText}
          typing={Boolean(typingStatus)}
          online={peerPresence?.online}
          onCall={directCallsAvailable ? (type) => void handleStartCall(type) : undefined}
          callingType={callingType}
          canCall={canCall}
          inCall={callEntry.inCall}
          onReturnToCall={callEntry.returnToCall}
          onBack={onBackToGroups}
          onSearch={() => setSearchOpen((open) => !open)}
          onOpenProfile={() => openView('info')}
        />

        {locationsAvailable && (
          <LiveShareBar groupId={directChat.conversationId} onOpen={() => setLocationOpen(true)} />
        )}
        <GroupChatPanel
          key={directChat.conversationId}
          groupId={directChat.conversationId}
          conversationKind="DIRECT"
          members={members}
          readOnlyReason={readOnlyReason}
          readOnlyNote={
            friendsOnly && (
              <FriendRefusal
                userId={directChat.peerUserId}
                name={peerName}
                access={access}
                text={`${peerName} only accepts messages from friends`}
              />
            )
          }
          emptyDescription={`Send a message to start chatting with ${peerName}.`}
          onUnreadChange={(count) =>
            emitGroupListEvent({
              type: 'unread',
              groupId: directChat.conversationId,
              count,
            })
          }
          onLastMessage={(message) =>
            emitGroupListEvent({
              type: 'last-message',
              groupId: directChat.conversationId,
              message,
            })
          }
          onTypingChange={setTypingTypers}
          onWriteForbidden={refreshDirectChat}
          attachItems={attachItems.length > 0 ? attachItems : undefined}
          searchOpen={searchOpen}
          onCloseSearch={() => setSearchOpen(false)}
          canPin
          createPollOpen={pollOpen}
          onCloseCreatePoll={() => setPollOpen(false)}
          onOpenEvent={(eventId) => onNavigate?.(eventPath(eventId))}
          onOpenLocation={locationsAvailable ? () => setLocationOpen(true) : undefined}
          refreshSignal={locationsSent}
          onCall={directCallsAvailable && canCall ? (video) => void handleStartCall(video ? 'VIDEO' : 'AUDIO') : undefined}
        />
      </div>
      <ChatForms form={form} groupId={directChat.conversationId} members={members} onChange={setForm} />
      <LocationModal
        open={locationOpen && locationsAvailable}
        groupId={directChat.conversationId}
        onClose={() => setLocationOpen(false)}
        onSent={() => setLocationsSent((n) => n + 1)}
      />
    </div>
  );
}
