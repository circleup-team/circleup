import { useEffect, useId, useMemo, useState } from 'react';
import { Alert, Button, Card, EmptyState, Spinner } from '../../components/ui/index.ts';
import { useAuth } from '../../shared/auth/index.ts';
import { createChatClient } from '../chat/chatClient.ts';
import { createGroupsClient } from '../groups/groupsClient.ts';
import type { GroupDto } from '../groups/types.ts';
import { formatApiErrorMessage } from '../groups/validation.ts';
import { eventPath } from './eventLogic.ts';
import { EventFormModal } from './EventFormModal.tsx';
import { EventListView } from './EventList.tsx';
import { GroupEventsPanel } from './GroupEventsPanel.tsx';
import type { EventDto } from './types.ts';
import { useEventsClient } from './useEventsClient.ts';
import './events.css';

export interface EventsHomePageProps {
  onNavigate: (path: string) => void;
}

/**
 * {@code /events}: the user's upcoming events across their groups (those they are going or might
 * go to), and every event of one group they pick.
 */
export function EventsHomePage({ onNavigate }: EventsHomePageProps) {
  const { authorizedFetch, apiBaseUrl } = useAuth();
  const client = useEventsClient();
  const groupsClient = useMemo(() => createGroupsClient(authorizedFetch, apiBaseUrl), [authorizedFetch, apiBaseUrl]);
  const groupSelectId = useId();

  const [groups, setGroups] = useState<GroupDto[] | null>(null);
  /** Names of the people the user has a personal chat with, by conversation. */
  const [directNames, setDirectNames] = useState<ReadonlyMap<string, string>>(new Map());
  const [groupsError, setGroupsError] = useState<string | null>(null);
  const [selectedGroupId, setSelectedGroupId] = useState('');
  const [mine, setMine] = useState<EventDto[] | null>(null);
  const [mineError, setMineError] = useState<string | null>(null);
  const [eventsEnabled, setEventsEnabled] = useState(true);
  const [createOpen, setCreateOpen] = useState(false);

  useEffect(() => {
    let cancelled = false;
    groupsClient
      .listGroups({ page: 0, size: 100, sortBy: 'updatedAt', sortDir: 'desc' })
      .then((page) => {
        if (cancelled) return;
        setGroups(page.content);
        setSelectedGroupId((current) => current || page.content[0]?.id || '');
      })
      .catch((err) => {
        if (cancelled) return;
        setGroups([]);
        setGroupsError(formatApiErrorMessage(err, 'Unable to load your groups.'));
      });
    Promise.all([createChatClient(authorizedFetch, apiBaseUrl).listDirectChats(), groupsClient.listContacts()])
      .then(([chats, contacts]) => {
        if (cancelled) return;
        const names = new Map(contacts.map((contact) => [contact.userId, contact.displayName]));
        setDirectNames(new Map(chats.map((chat) => [chat.conversationId, names.get(chat.peerUserId) ?? 'Direct chat'])));
      })
      .catch(() => undefined);
    client
      .listMyUpcoming({ page: 0, size: 50 })
      .then((page) => {
        if (!cancelled) setMine(page.items);
      })
      .catch((err) => {
        if (cancelled) return;
        setMine([]);
        setMineError(formatApiErrorMessage(err, 'Unable to load your events.'));
      });
    client
      .getEffectiveRules()
      .then((rules) => {
        if (!cancelled) setEventsEnabled(rules.eventsEnabled);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [client, groupsClient, authorizedFetch, apiBaseUrl]);

  const groupNames = useMemo(() => new Map([...directNames, ...(groups ?? []).map((g) => [g.id, g.name] as const)]), [groups, directNames]);
  const openEvent = (eventId: string) => onNavigate(eventPath(eventId));
  const hasGroups = (groups?.length ?? 0) > 0;

  return (
    <div className="cu-events-stack">
      <Card
        title="Your upcoming events"
        subtitle="Events you're going or might go to, in all your groups and chats."
        actions={
          eventsEnabled && hasGroups ? (
            <Button variant="primary" size="sm" onClick={() => setCreateOpen(true)}>
              New event
            </Button>
          ) : undefined
        }
      >
        {mineError && (
          <Alert tone="danger" title="Could not load your events">
            {mineError}
          </Alert>
        )}
        {mine === null ? (
          <Spinner size="md" label="Loading your events..." />
        ) : (
          <EventListView
            events={mine}
            onOpen={openEvent}
            groupNames={groupNames}
            emptyTitle="Nothing on your calendar"
            emptyDescription="When you answer Going or Maybe to an event, it shows up here."
          />
        )}
      </Card>

      <Card title="Group events" subtitle="Everything planned in a group, including events you haven't answered.">
        {groupsError && (
          <Alert tone="danger" title="Could not load groups">
            {groupsError}
          </Alert>
        )}
        {groups === null ? (
          <Spinner size="md" label="Loading groups..." />
        ) : !hasGroups ? (
          <EmptyState
            title="No groups yet"
            description="Events happen inside a group. Create or join a group first."
            action={
              <Button variant="primary" size="sm" onClick={() => onNavigate('/groups')}>
                Open Groups
              </Button>
            }
          />
        ) : (
          <div className="cu-events-stack">
            <div className="cu-field cu-events-group-picker">
              <label className="cu-field-label" htmlFor={groupSelectId}>
                Group
              </label>
              <select
                id={groupSelectId}
                className="cu-events-select"
                value={selectedGroupId}
                onChange={(e) => setSelectedGroupId(e.target.value)}
              >
                {groups.map((group) => (
                  <option key={group.id} value={group.id}>
                    {group.name}
                  </option>
                ))}
              </select>
            </div>
            {selectedGroupId && (
              <GroupEventsPanel
                key={selectedGroupId}
                groupId={selectedGroupId}
                onOpenEvent={openEvent}
                eventsEnabled={eventsEnabled}
                client={client}
              />
            )}
          </div>
        )}
      </Card>

      <EventFormModal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        client={client}
        mode="create"
        groupOptions={(groups ?? []).map((g) => ({ id: g.id, name: g.name }))}
        defaultGroupId={selectedGroupId}
        onSaved={(created) => openEvent(created.eventId)}
      />
    </div>
  );
}
