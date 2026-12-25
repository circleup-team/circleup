import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Button,
  Card,
  Icon,
  type MenuItem,
  Spinner,
  useToast,
} from '../../components/ui/index.ts';
import { useAuth } from '../../shared/auth/index.ts';
import { isFlagOn } from '../../shared/flags/index.ts';
import { UserAvatar } from '../../shared/photos/index.ts';
import { MemberProfileModal, type ProfileSubject } from '../blocks/index.ts';
import { startOrOpenDirectCall, useOptionalCalls } from '../calls/callsContext.ts';
import type { CallType } from '../calls/types.ts';
import { emitGroupListEvent } from '../groups/groupListEvents.ts';
import { createGroupsClient } from '../groups/groupsClient.ts';
import type { ContactDto } from '../groups/types.ts';
import { formatApiErrorMessage } from '../groups/validation.ts';
import { createChatClient } from './chatClient.ts';
import { typingLabel } from './chatLogic.ts';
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
}

const DEFAULT_BLOCKED_NOTE =
  'You can still read the chat, but new messages cannot be sent in this conversation.';

export function DirectChatPage({ conversationId, onBackToGroups }: DirectChatPageProps) {
  const { authorizedFetch, apiBaseUrl, user } = useAuth();
  const { showToast } = useToast();
  const calls = useOptionalCalls();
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
  const [profileOpen, setProfileOpen] = useState(false);
  const [typingNames, setTypingNames] = useState<string[]>([]);
  const [callingType, setCallingType] = useState<CallType | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);

  const presence = useGroupPresence(conversationId);

  const refreshDirectChat = useCallback(() => {
    setReloadNonce((n) => n + 1);
  }, []);

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      chatClient.getDirectChat(conversationId),
      groupsClient.listContacts().catch(() => [] as ContactDto[]),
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
  }, [chatClient, groupsClient, conversationId, reloadNonce]);

  const contact = useMemo(
    () => contacts.find((item) => item.userId === directChat?.peerUserId) ?? null,
    [contacts, directChat],
  );
  const peerName = contact?.displayName ?? 'Direct chat';
  const peerPresence = directChat?.canSend ? presence.get(directChat.peerUserId) : undefined;
  const statusText = useMemo(() => {
    const typing = directChat?.canSend ? typingLabel(typingNames) : null;
    if (typing) return typing;
    if (directChat && !directChat.canSend) return 'Read only';
    return (
      presenceLabel(peerPresence) ??
      contact?.primarySharedGroupName ??
      'Direct chat'
    );
  }, [contact?.primarySharedGroupName, directChat, peerPresence, typingNames]);

  const members = useMemo<ChatMember[]>(() => {
    const list: ChatMember[] = [];
    if (user) list.push({ userId: user.id, displayName: user.name });
    if (directChat) list.push({ userId: directChat.peerUserId, displayName: peerName });
    return list;
  }, [directChat, peerName, user]);

  const attachItems = useMemo<MenuItem[]>(() => {
    const items: MenuItem[] = [];
    if (isFlagOn('SOON_CHAT_PHOTOS')) {
      items.push({ id: 'chat-photo', label: 'Photo in chat', icon: 'image', soon: true });
    }
    if (isFlagOn('SOON_CHAT_FILES')) {
      items.push({ id: 'file', label: 'File', icon: 'file', soon: true });
    }
    return items;
  }, []);

  async function handleStartCall(type: CallType) {
    if (!calls || !directChat || callingType !== null) return;
    setCallingType(type);
    try {
      await startOrOpenDirectCall(calls, directChat.peerUserId, type, directChat.conversationId);
    } catch (err) {
      showToast({
        tone: 'danger',
        title: 'Could not start call',
        message: formatApiErrorMessage(err, 'Unable to start the direct call.'),
      });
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

  const directCallsAvailable = Boolean(calls && isFlagOn('FEATURE_DIRECT_CALLS'));
  const readOnlyReason = directChat.canSend
    ? null
    : (directChat.readOnlyReason?.trim() || DEFAULT_BLOCKED_NOTE);

  return (
    <div className="cu-group-page">
      <div className="cu-group-main">
        <header className="cu-page-header cu-group-header">
          <button
            type="button"
            className="cu-icon-btn cu-phone-only"
            aria-label="Back to chats"
            onClick={onBackToGroups}
          >
            <Icon name="back" />
          </button>
          <button
            type="button"
            className="cu-group-title"
            aria-label={`Open profile for ${peerName}`}
            onClick={() => setProfileOpen(true)}
          >
            <UserAvatar
              id={directChat.peerUserId}
              name={peerName}
              size={40}
              online={peerPresence?.online}
            />
            <span>
              <h1 className="cu-page-title">{peerName}</h1>
              <span className="cu-group-status">{statusText}</span>
            </span>
          </button>
          {directCallsAvailable && (
            <div className="cu-call-button-group" role="group" aria-label="Start a direct call">
              <button
                type="button"
                className="cu-icon-btn"
                aria-label={`Video call ${peerName}`}
                title="Video call"
                aria-busy={callingType === 'VIDEO'}
                disabled={!directChat.canSend || callingType !== null}
                onClick={() => void handleStartCall('VIDEO')}
              >
                <Icon name="video" />
              </button>
              <button
                type="button"
                className="cu-icon-btn"
                aria-label={`Audio call ${peerName}`}
                title="Audio call"
                aria-busy={callingType === 'AUDIO'}
                disabled={!directChat.canSend || callingType !== null}
                onClick={() => void handleStartCall('AUDIO')}
              >
                <Icon name="phone" />
              </button>
            </div>
          )}
          <button
            type="button"
            className="cu-icon-btn"
            aria-label="Search messages"
            onClick={() => setSearchOpen((open) => !open)}
          >
            <Icon name="search" />
          </button>
          <button
            type="button"
            className="cu-icon-btn"
            aria-label="Contact info"
            onClick={() => setProfileOpen(true)}
          >
            <Icon name="more" />
          </button>
        </header>

        <GroupChatPanel
          key={directChat.conversationId}
          groupId={directChat.conversationId}
          conversationKind="DIRECT"
          members={members}
          readOnlyReason={readOnlyReason}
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
          onTypingChange={setTypingNames}
          onWriteForbidden={refreshDirectChat}
          attachItems={attachItems.length > 0 ? attachItems : undefined}
          searchOpen={searchOpen}
          onCloseSearch={() => setSearchOpen(false)}
          canPin
        />
      </div>

      <MemberProfileModal
        member={
          profileOpen
            ? ({
                userId: directChat.peerUserId,
                displayName: peerName,
                subtitle: directChat.canSend
                  ? (presenceLabel(peerPresence) ?? contact?.primarySharedGroupName ?? 'Direct chat')
                  : 'Messaging unavailable',
                online: peerPresence?.online,
              } satisfies ProfileSubject)
            : null
        }
        onClose={() => setProfileOpen(false)}
        onBlockedChange={() => {
          refreshDirectChat();
          emitGroupListEvent({ type: 'groups-changed' });
        }}
      />
    </div>
  );
}
