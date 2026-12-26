import { RING_TIMEOUT_MS } from './callSignals.ts';
import type { AwayMemberDto } from './types.ts';

/** Where someone who may be in the call is. */
export type PersonState = 'in-call' | 'ringing' | 'declined' | 'left' | 'no-answer' | 'not-called';

export interface CallPerson {
  userId: string;
  state: PersonState;
}

const ORDER: readonly PersonState[] = ['in-call', 'ringing', 'declined', 'left', 'no-answer', 'not-called'];

/** What happened last to someone who is not in the call. */
export function awayState(away: AwayMemberDto | undefined, nowMs: number): PersonState {
  const at = (value: string | null | undefined) => (value ? Date.parse(value) : Number.NEGATIVE_INFINITY);
  const rung = at(away?.rungAt);
  const declined = at(away?.declinedAt);
  const left = at(away?.leftAt);
  const last = Math.max(rung, declined, left);
  if (!Number.isFinite(last)) return 'not-called';
  if (declined === last) return 'declined';
  if (left === last) return 'left';
  return nowMs - rung < RING_TIMEOUT_MS ? 'ringing' : 'no-answer';
}

/** Everyone who may be in the call, those in it first; the order of {@code memberIds} is kept. */
export function listCallPeople(
  memberIds: readonly string[],
  presentIds: readonly string[],
  away: readonly AwayMemberDto[],
  nowMs: number,
): CallPerson[] {
  const present = new Set(presentIds);
  const byId = new Map(away.map((member) => [member.userId, member]));
  return Array.from(new Set([...memberIds, ...presentIds]))
    .map((userId): CallPerson => ({
      userId,
      state: present.has(userId) ? 'in-call' : awayState(byId.get(userId), nowMs),
    }))
    .sort((a, b) => ORDER.indexOf(a.state) - ORDER.indexOf(b.state));
}

export function describePersonState(state: PersonState): string {
  switch (state) {
    case 'in-call':
      return 'In the call';
    case 'ringing':
      return 'Ringing…';
    case 'declined':
      return 'Declined';
    case 'left':
      return 'Left the call';
    case 'no-answer':
      return 'No answer';
    default:
      return 'Not called';
  }
}

export function canRing(state: PersonState): boolean {
  return state !== 'in-call' && state !== 'ringing';
}

/** Those the call was for and who are not in it now: whom "Ring again" rings. */
export function ringAgainIds(people: readonly CallPerson[]): string[] {
  return people.filter(({ state }) => canRing(state) && state !== 'not-called').map(({ userId }) => userId);
}

/**
 * Whom to call when calling again after nobody answered: the same people, or null for everyone in
 * the group.
 */
export function callAgainIds(
  away: readonly AwayMemberDto[] | undefined,
  memberIds: readonly string[],
  selfId: string,
): string[] | null {
  const rung = (away ?? []).filter((member) => member.rungAt && member.userId !== selfId).map((member) => member.userId);
  const others = memberIds.filter((id) => id !== selfId);
  return rung.length === 0 || others.every((id) => rung.includes(id)) ? null : rung;
}
