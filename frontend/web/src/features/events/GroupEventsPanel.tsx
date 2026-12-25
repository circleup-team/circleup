import { useEffect, useState } from 'react';
import { Alert, Button, Spinner } from '../../components/ui/index.ts';
import { formatApiErrorMessage } from '../groups/validation.ts';
import { EventFormModal } from './EventFormModal.tsx';
import { EventListView } from './EventList.tsx';
import type { EventsClient } from './eventsClient.ts';
import type { EventDto, EventListWhen } from './types.ts';
import { useEventsClient } from './useEventsClient.ts';
import './events.css';

const PAGE_SIZE = 20;

export interface GroupEventsPanelProps {
  groupId: string;
  onOpenEvent: (eventId: string) => void;
  /** R-EVT-1; when false the New event button is hidden. Loaded from the rules when left out. */
  eventsEnabled?: boolean;
  client?: EventsClient;
  /** Opens the New event form straight away (the chat's paperclip menu). */
  initialCreateOpen?: boolean;
}

/** A group's events, upcoming or past, with a New event button (FR-EVT-01). */
export function GroupEventsPanel({
  groupId,
  onOpenEvent,
  eventsEnabled,
  client: clientOverride,
  initialCreateOpen = false,
}: GroupEventsPanelProps) {
  const client = useEventsClient(clientOverride);
  const [when, setWhen] = useState<EventListWhen>('upcoming');
  const [events, setEvents] = useState<EventDto[] | null>(null);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(0);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(initialCreateOpen);
  const [rulesEnabled, setRulesEnabled] = useState<boolean>(eventsEnabled ?? true);
  const [reloadNonce, setReloadNonce] = useState(0);

  useEffect(() => {
    if (eventsEnabled !== undefined) {
      return;
    }
    let cancelled = false;
    client
      .getEffectiveRules()
      .then((rules) => {
        if (!cancelled) setRulesEnabled(rules.eventsEnabled);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [client, eventsEnabled]);

  useEffect(() => {
    let cancelled = false;
    client
      .listGroupEvents(groupId, { when, page: 0, size: PAGE_SIZE })
      .then((result) => {
        if (cancelled) return;
        setEvents(result.items);
        setTotal(result.total);
        setPage(0);
        setError(null);
      })
      .catch((err) => {
        if (cancelled) return;
        setEvents([]);
        setTotal(0);
        setError(formatApiErrorMessage(err, 'Unable to load events.'));
      });
    return () => {
      cancelled = true;
    };
  }, [client, groupId, when, reloadNonce]);

  async function loadMore() {
    setLoadingMore(true);
    try {
      const result = await client.listGroupEvents(groupId, { when, page: page + 1, size: PAGE_SIZE });
      setEvents((prev) => {
        const seen = new Set((prev ?? []).map((e) => e.eventId));
        return [...(prev ?? []), ...result.items.filter((e) => !seen.has(e.eventId))];
      });
      setTotal(result.total);
      setPage(result.page);
    } catch (err) {
      setError(formatApiErrorMessage(err, 'Unable to load more events.'));
    } finally {
      setLoadingMore(false);
    }
  }

  const canCreate = eventsEnabled ?? rulesEnabled;

  return (
    <div className="cu-events-stack">
      <div className="cu-events-toolbar">
        <div className="cu-events-segmented" role="group" aria-label="Which events">
          {(['upcoming', 'past'] as const).map((value) => (
            <button
              key={value}
              type="button"
              className={['cu-events-segment', when === value ? 'cu-events-segment-active' : ''].filter(Boolean).join(' ')}
              aria-pressed={when === value}
              onClick={() => {
                if (value !== when) {
                  setEvents(null);
                  setWhen(value);
                }
              }}
            >
              {value === 'upcoming' ? 'Upcoming' : 'Past'}
            </button>
          ))}
        </div>
        {canCreate && (
          <Button variant="primary" size="sm" onClick={() => setCreateOpen(true)}>
            New event
          </Button>
        )}
      </div>

      {error && (
        <Alert tone="danger" title="Could not load events" onDismiss={() => setError(null)}>
          {error}
        </Alert>
      )}

      {events === null ? (
        <Spinner size="md" label="Loading events..." />
      ) : (
        <>
          <EventListView
            events={events}
            onOpen={onOpenEvent}
            emptyTitle={when === 'upcoming' ? 'Nothing planned yet' : 'No past events'}
            emptyDescription={
              when === 'upcoming'
                ? canCreate
                  ? 'Plan something: create an event and members can say if they are coming.'
                  : 'Events are turned off for your account.'
                : 'Events that have ended show up here.'
            }
            emptyAction={
              when === 'upcoming' && canCreate ? (
                <Button variant="primary" size="sm" onClick={() => setCreateOpen(true)}>
                  Create an event
                </Button>
              ) : undefined
            }
          />
          {events.length < total && (
            <div className="cu-events-more">
              <Button variant="secondary" size="sm" loading={loadingMore} onClick={() => void loadMore()}>
                Show more
              </Button>
            </div>
          )}
        </>
      )}

      <EventFormModal
        open={createOpen && canCreate}
        onClose={() => setCreateOpen(false)}
        client={client}
        mode="create"
        groupId={groupId}
        onSaved={(created) => {
          if (when === 'upcoming') {
            setReloadNonce((n) => n + 1);
          }
          onOpenEvent(created.eventId);
        }}
      />
    </div>
  );
}
