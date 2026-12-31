import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Avatar,
  Badge,
  Button,
  Card,
  EmptyState,
  Icon,
  Input,
  Spinner,
  useToast,
} from '../../components/ui/index.ts';
import { useAuth } from '../../shared/auth/index.ts';
import { isFlagOn } from '../../shared/flags/index.ts';
import { CallsApiError, type CallType } from '../calls/types.ts';
import { startOrOpenDirectCall, useOptionalCalls } from '../calls/callsContext.ts';
import { useCallEntry } from '../calls/useCallEntry.ts';
import { DirectChatButton } from '../chat/DirectChatButton.tsx';
import { FriendRefusal } from '../friends/FriendRefusal.tsx';
import { refusalText } from '../friends/friendLogic.ts';
import { useFriendAccess, type FriendAccessMap } from '../friends/useFriendAccess.ts';
import { MemberProfileModal, type ProfileSubject } from '../blocks/index.ts';
import { createGroupsClient } from '../groups/groupsClient.ts';
import type { ContactDto } from '../groups/types.ts';
import { formatApiErrorMessage } from '../groups/validation.ts';
import { filterContacts, sharedGroupSubtitle } from './contactsLogic.ts';
import './contacts.css';

export interface ContactsPageProps {
  onNavigate: (path: string) => void;
  /** Optional pre-seeded contacts list for isolated tests. */
  initialContacts?: readonly ContactDto[];
  /** Optional override for the Call button action. */
  onCall?: (contact: ContactDto) => void;
  /** Known already (tests). */
  initialAccess?: FriendAccessMap;
}

export function ContactsPage({ onNavigate, initialContacts, onCall, initialAccess }: ContactsPageProps) {
  const { authorizedFetch, apiBaseUrl } = useAuth();
  const { showToast } = useToast();
  const calls = useOptionalCalls();
  const callEntry = useCallEntry();
  const client = useMemo(() => createGroupsClient(authorizedFetch, apiBaseUrl), [authorizedFetch, apiBaseUrl]);

  const [contacts, setContacts] = useState<ContactDto[]>(() => (initialContacts ? [...initialContacts] : []));
  const [loading, setLoading] = useState(initialContacts === undefined);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [callingId, setCallingId] = useState<string | null>(null);
  const [selectedContact, setSelectedContact] = useState<ContactDto | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);

  useEffect(() => {
    if (initialContacts !== undefined && reloadNonce === 0) return;
    let cancelled = false;
    client
      .listContacts()
      .then((rows) => {
        if (cancelled) return;
        setContacts(rows);
        setError(null);
      })
      .catch((err) => {
        if (!cancelled) {
          setError(formatApiErrorMessage(err, 'Unable to load contacts.'));
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [client, initialContacts, reloadNonce]);

  const handleRetry = useCallback(() => {
    setLoading(true);
    setError(null);
    setReloadNonce((n) => n + 1);
  }, []);

  const directCallsEnabled = isFlagOn('FEATURE_DIRECT_CALLS');

  const handleStartCall = useCallback(
    async (contact: ContactDto, type: CallType = 'AUDIO') => {
      if (onCall) {
        onCall(contact);
        return;
      }
      if (!calls) {
        onNavigate('/calls');
        return;
      }
      if (callEntry.inCall) {
        callEntry.returnToCall();
        return;
      }
      setCallingId(contact.userId);
      try {
        if (directCallsEnabled) {
          await startOrOpenDirectCall(calls, contact.userId, type);
        } else if (contact.primarySharedGroupId) {
          await calls.startCall(contact.primarySharedGroupId, type);
        }
      } catch (err) {
        if (err instanceof CallsApiError && err.status === 409) {
          showToast({
            tone: 'info',
            title: 'Call already active',
            message: directCallsEnabled
              ? `You already have a call open with ${contact.displayName}.`
              : `Opening ${contact.primarySharedGroupName} to join the active call.`,
          });
          onNavigate(
            directCallsEnabled
              || !contact.primarySharedGroupId
              ? '/calls'
              : `/groups/${encodeURIComponent(contact.primarySharedGroupId)}/chat`,
          );
        } else {
          showToast({
            tone: 'danger',
            title: 'Could not start call',
            message: formatApiErrorMessage(err, 'Unable to start the call.'),
          });
        }
      } finally {
        setCallingId(null);
      }
    },
    [callEntry, calls, directCallsEnabled, onCall, onNavigate, showToast],
  );

  const contactIds = useMemo(() => contacts.map((contact) => contact.userId), [contacts]);
  const { access } = useFriendAccess(contactIds, initialAccess);
  const visible = useMemo(() => filterContacts(contacts, search), [contacts, search]);

  return (
    <div className="cu-contacts-stack">
      <Card
        title="Contacts"
        subtitle="Your friends and the people in your groups."
        actions={<Badge tone="neutral">{contacts.length}</Badge>}
      >
        <div className="cu-contacts-stack">
          {contacts.length > 0 && (
            <div className="cu-contacts-toolbar">
              <div className="cu-contacts-search">
                <Input
                  label="Search contacts"
                  placeholder="Filter by name or group..."
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                />
              </div>
            </div>
          )}

          {loading ? (
            <Spinner size="md" label="Loading contacts..." />
          ) : error ? (
            <Alert
              tone="danger"
              title="Could not load contacts"
              actions={
                <Button variant="secondary" size="sm" onClick={handleRetry}>
                  Retry
                </Button>
              }
            >
              {error}
            </Alert>
          ) : contacts.length === 0 ? (
            <EmptyState
              title="No contacts yet"
              description="Join a group to see contacts."
              action={
                <Button variant="primary" size="sm" onClick={() => onNavigate('/groups')}>
                  Browse groups
                </Button>
              }
            />
          ) : visible.length === 0 ? (
            <EmptyState
              title="No matching contacts"
              description={`No contacts match "${search.trim()}".`}
              action={
                <Button variant="secondary" size="sm" onClick={() => setSearch('')}>
                  Clear filter
                </Button>
              }
            />
          ) : (
            <ul className="cu-contacts-list" aria-label="Contacts">
              {visible.map((contact) => (
                <li key={contact.userId} className="cu-contacts-row">
                  <button
                    type="button"
                    className="cu-member-row-btn"
                    style={{ flex: 1, minWidth: 0 }}
                    onClick={() => setSelectedContact(contact)}
                  >
                    <Avatar id={contact.userId} name={contact.displayName} size={42} />
                    <div className="cu-contacts-info">
                      <span className="cu-contacts-name">{contact.displayName}</span>
                      <span className="cu-contacts-meta">{sharedGroupSubtitle(contact)}</span>
                    </div>
                  </button>
                  {refusalText(contact.displayName, access.get(contact.userId)) && (
                    <FriendRefusal
                      userId={contact.userId}
                      name={contact.displayName}
                      access={access.get(contact.userId)}
                    />
                  )}
                  <div className="cu-contacts-actions">
                    {access.get(contact.userId)?.canMessage === false ? null : isFlagOn('FEATURE_DIRECT_CHAT') ? (
                      <DirectChatButton
                        targetUserId={contact.userId}
                        displayName={contact.displayName}
                        label="Chat"
                        onNavigate={onNavigate}
                      />
                    ) : (
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() =>
                          contact.primarySharedGroupId
                            ? onNavigate(`/groups/${encodeURIComponent(contact.primarySharedGroupId)}/chat`)
                            : undefined
                        }
                      >
                        Chat
                      </Button>
                    )}
                    {access.get(contact.userId)?.canCall === false ? null : callEntry.inCall ? (
                      <Button variant="primary" size="sm" onClick={callEntry.returnToCall}>
                        <Icon name="phone" size={16} />
                        <span>{callEntry.returnLabel}</span>
                      </Button>
                    ) : (
                      <>
                        <Button
                          variant="primary"
                          size="sm"
                          loading={callingId === contact.userId}
                          disabled={callingId !== null}
                          onClick={() => void handleStartCall(contact, 'AUDIO')}
                        >
                          <Icon name="phone" size={16} />
                          <span>Call</span>
                        </Button>
                        {directCallsEnabled && calls && (
                          <Button
                            variant="secondary"
                            size="sm"
                            aria-label={`Video call ${contact.displayName}`}
                            disabled={callingId !== null}
                            onClick={() => void handleStartCall(contact, 'VIDEO')}
                          >
                            <Icon name="video" size={16} />
                          </Button>
                        )}
                      </>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </Card>

      <MemberProfileModal
        member={
          selectedContact
            ? ({
                userId: selectedContact.userId,
                displayName: selectedContact.displayName,
                subtitle: sharedGroupSubtitle(selectedContact),
              } satisfies ProfileSubject)
            : null
        }
        onClose={() => setSelectedContact(null)}
      />
    </div>
  );
}
