import type { AwayMemberDto, IncomingCall } from './types.ts';

type Ring = Pick<IncomingCall, 'callId' | 'notificationId' | 'receivedAt'>;

function keyOf(ring: Ring): string {
  return ring.notificationId ?? `${ring.callId}@${ring.receivedAt}`;
}

/**
 * The rings this tab is done with. Kept per ring and not per call: someone who declined or left
 * can be rung again for the same call. A call that ended never rings again.
 */
export class RingLog {
  private readonly seen = new Set<string>();
  private readonly over = new Set<string>();

  isNew(ring: Ring): boolean {
    return !this.over.has(ring.callId) && !this.seen.has(keyOf(ring));
  }

  isSame(a: Ring, b: Ring): boolean {
    return keyOf(a) === keyOf(b);
  }

  /** Answered, declined, hidden or missed. */
  handled(ring: Ring): void {
    this.seen.add(keyOf(ring));
  }

  ended(callId: string): void {
    this.over.add(callId);
  }
}

/** Whether the user has declined, or been in the call and left, since they were last rung (maybe on another device). */
export function answeredRing(away: AwayMemberDto | undefined): boolean {
  if (!away) return false;
  const rung = away.rungAt ? Date.parse(away.rungAt) : 0;
  return [away.declinedAt, away.leftAt].some((at) => at !== null && at !== undefined && Date.parse(at) >= rung);
}
