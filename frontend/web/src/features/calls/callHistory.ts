import { formatCallDuration } from './callSignals.ts';
import type { CallHistoryItemDto } from './types.ts';

export interface CallHistoryLine {
  text: string;
  /** Shown in red: the user did not get to this call. */
  missed: boolean;
  outgoing: boolean;
}

/** "Outgoing video call · 4:05", "Missed audio call". */
export function describeHistoryItem({ call, outcome, answered }: CallHistoryItemDto): CallHistoryLine {
  const kind = call.type === 'VIDEO' ? 'video call' : 'audio call';
  const outgoing = outcome === 'OUTGOING';
  if (call.status !== 'ENDED') {
    return { text: call.type === 'VIDEO' ? 'Video call in progress' : 'Audio call in progress', missed: false, outgoing };
  }
  if (outcome === 'MISSED') return { text: `Missed ${kind}`, missed: true, outgoing };
  if (outcome === 'DECLINED') return { text: `Declined ${kind}`, missed: false, outgoing };

  const lasted = call.endedAt ? Date.parse(call.endedAt) - Date.parse(call.startedAt) : NaN;
  const detail = !answered ? 'No answer' : Number.isNaN(lasted) ? '' : formatCallDuration(lasted);
  const text = `${outgoing ? 'Outgoing' : 'Incoming'} ${kind}`;
  return { text: detail ? `${text} · ${detail}` : text, missed: false, outgoing };
}

/** Adds the next page, leaving out calls already in the list. */
export function appendHistory(
  current: readonly CallHistoryItemDto[],
  next: readonly CallHistoryItemDto[],
): CallHistoryItemDto[] {
  const known = new Set(current.map((item) => item.call.callId));
  return [...current, ...next.filter((item) => !known.has(item.call.callId))];
}
