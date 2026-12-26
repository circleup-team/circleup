import { useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Button,
  EmptyState,
  Input,
  Modal,
  Spinner,
} from '../../components/ui/index.ts';
import { useAuth } from '../../shared/auth/index.ts';
import { UserAvatar } from '../../shared/photos/index.ts';
import { filterContacts, sharedGroupSubtitle } from '../contacts/contactsLogic.ts';
import { createGroupsClient } from '../groups/groupsClient.ts';
import type { ContactDto } from '../groups/types.ts';
import { formatApiErrorMessage } from '../groups/validation.ts';
import { openDirectChatWithUser } from './directChatNavigation.ts';

export interface NewDirectChatModalProps {
  open: boolean;
  onClose: () => void;
  onNavigate: (path: string) => void;
  /** Optional pre-seeded contacts list for tests. */
  initialContacts?: readonly ContactDto[];
}

function NewDirectChatPicker({
  onClose,
  onNavigate,
  initialContacts,
}: Omit<NewDirectChatModalProps, 'open'>) {
  const { authorizedFetch, apiBaseUrl } = useAuth();
  const groupsClient = useMemo(
    () => createGroupsClient(authorizedFetch, apiBaseUrl),
    [authorizedFetch, apiBaseUrl],
  );

  const [contacts, setContacts] = useState<ContactDto[]>(() =>
    initialContacts ? [...initialContacts] : [],
  );
  const [loading, setLoading] = useState(initialContacts === undefined);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [openingId, setOpeningId] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);

  useEffect(() => {
    if (initialContacts !== undefined) return;
    let cancelled = false;
    groupsClient
      .listContacts()
      .then((rows) => {
        if (!cancelled) {
          setContacts(rows);
          setError(null);
        }
      })
      .catch((err) => {
        if (!cancelled) setError(formatApiErrorMessage(err, 'Unable to load contacts.'));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [groupsClient, initialContacts, reloadNonce]);

  const visible = useMemo(() => filterContacts(contacts, search), [contacts, search]);

  async function selectContact(contact: ContactDto) {
    if (openingId) return;
    setOpeningId(contact.userId);
    setActionError(null);
    try {
      await openDirectChatWithUser(authorizedFetch, apiBaseUrl, contact.userId, onNavigate);
      onClose();
    } catch (err) {
      setActionError(formatApiErrorMessage(err, 'Unable to open direct chat.'));
    } finally {
      setOpeningId(null);
    }
  }

  return (
    <div className="cu-forward-picker">
      {actionError && (
        <Alert tone="danger" title="Could not open chat" onDismiss={() => setActionError(null)}>
          {actionError}
        </Alert>
      )}

      {contacts.length > 0 && (
        <Input
          label="Find someone"
          placeholder="Filter by name or group..."
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
      )}

      {loading ? (
        <Spinner size="md" label="Loading contacts..." />
      ) : error ? (
        <Alert
          tone="danger"
          title="Could not load contacts"
          actions={
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                setLoading(true);
                setError(null);
                setReloadNonce((n) => n + 1);
              }}
            >
              Retry
            </Button>
          }
        >
          {error}
        </Alert>
      ) : contacts.length === 0 ? (
        <EmptyState
          title="No contacts yet"
          description="Join a group first so you have people you can message."
        />
      ) : visible.length === 0 ? (
        <EmptyState
          title="No matching contacts"
          description={`No contacts match "${search.trim()}".`}
          action={
            <Button variant="secondary" size="sm" onClick={() => setSearch('')}>
              Clear search
            </Button>
          }
        />
      ) : (
        <div className="cu-forward-list" role="list" aria-label="Shared group contacts">
          {visible.map((contact) => (
            <button
              key={contact.userId}
              type="button"
              role="listitem"
              className="cu-forward-group-row"
              disabled={openingId !== null}
              onClick={() => void selectContact(contact)}
            >
              <span className="cu-dm-picker-person">
                <UserAvatar id={contact.userId} name={contact.displayName} size={34} />
                <span className="cu-dm-picker-text">
                  <span className="cu-forward-group-name">{contact.displayName}</span>
                  <span className="cu-forward-group-meta">{sharedGroupSubtitle(contact)}</span>
                </span>
              </span>
              {openingId === contact.userId && <Spinner size="sm" />}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** Modal picker showing contacts you share a group with so you can start or open a 1:1 chat. */
export function NewDirectChatModal({
  open,
  onClose,
  onNavigate,
  initialContacts,
}: NewDirectChatModalProps) {
  return (
    <Modal open={open} onClose={onClose} title="New direct message" size="sm">
      {open && (
        <NewDirectChatPicker
          onClose={onClose}
          onNavigate={onNavigate}
          initialContacts={initialContacts}
        />
      )}
    </Modal>
  );
}
