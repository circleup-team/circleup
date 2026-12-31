import { useParticipants } from '@livekit/components-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { canRing, listCallPeople, type CallPerson } from './callPeople.ts';
import type { CallsClient } from './callsClient.ts';
import type { AwayMemberDto } from './types.ts';

/** How often who declined or left is asked for, while it is on screen. */
const POLL_MS = 4_000;

export interface CallPeopleState {
  people: CallPerson[];
  /** False until the first answer from Call Service. */
  known: boolean;
  alone: boolean;
  /** Being rung by this user right now. */
  ringingIds: ReadonlySet<string>;
  ring: (userIds: string[] | null) => Promise<void>;
}

/**
 * Who is in the call and what became of the others. Asks Call Service only while someone looks:
 * with the panel open, or when the user is alone in the call.
 */
export function useCallPeople({
  client,
  callId,
  memberIds,
  visible = true,
  watching,
  onError,
}: {
  client: CallsClient;
  callId: string;
  memberIds: readonly string[];
  /** False while the call is minimised and nobody can see the answer. */
  visible?: boolean;
  watching: boolean;
  onError: (error: unknown) => void;
}): CallPeopleState {
  const participants = useParticipants();
  const presentKey = participants.map((participant) => participant.identity).filter(Boolean).join();
  const alone = participants.length <= 1;
  const [away, setAway] = useState<AwayMemberDto[] | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [ringingIds, setRingingIds] = useState<ReadonlySet<string>>(new Set());
  const active = visible && (watching || alone);

  const load = useCallback(async () => {
    try {
      const details = await client.getCall(callId);
      setAway(details.away ?? []);
    } catch {
      // Asked again soon.
    }
    setNow(Date.now());
  }, [client, callId]);

  // Also when someone comes or goes, so that they do not show with their old state.
  useEffect(() => {
    if (!active) return undefined;
    const first = setTimeout(() => void load(), 0);
    const timer = setInterval(() => void load(), POLL_MS);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }, [active, load, presentKey]);

  const people = useMemo(
    () => listCallPeople(memberIds, presentKey ? presentKey.split(',') : [], away ?? [], now),
    [memberIds, presentKey, away, now],
  );

  const ring = useCallback(
    async (userIds: string[] | null) => {
      const ids = userIds ?? people.filter(({ state }) => canRing(state)).map(({ userId }) => userId);
      setRingingIds((before) => new Set([...before, ...ids]));
      try {
        await client.ringCall(callId, userIds);
        await load();
      } catch (error) {
        onError(error);
      } finally {
        setRingingIds((before) => new Set([...before].filter((id) => !ids.includes(id))));
      }
    },
    [callId, client, load, onError, people],
  );

  return { people, known: away !== null, alone, ringingIds, ring };
}
