import type { AdminCallDto, AdminCallStatus, AdminCallType } from './types.ts';

/** How often the active calls list reloads while auto-refresh is on. */
export const ACTIVE_CALLS_REFRESH_MS = 15_000;
/** How many open calls the portal asks for; the service allows up to 500. */
export const ACTIVE_CALLS_LIMIT = 200;

export interface AdminCallFilters {
  status: 'ALL' | AdminCallStatus;
  type: 'ALL' | AdminCallType;
  /** Matched against call, group, caller, participant and event IDs, region and org. */
  search: string;
}

export const DEFAULT_CALL_FILTERS: AdminCallFilters = { status: 'ALL', type: 'ALL', search: '' };

export function filterAdminCalls(
  calls: readonly AdminCallDto[],
  filters: AdminCallFilters,
): AdminCallDto[] {
  const needle = filters.search.trim().toLowerCase();
  return calls.filter((call) => {
    if (filters.status !== 'ALL' && call.status !== filters.status) return false;
    if (filters.type !== 'ALL' && call.type !== filters.type) return false;
    if (!needle) return true;
    const haystack = [
      call.callId,
      call.groupId ?? '',
      call.targetUserId ?? '',
      call.startedBy,
      call.eventId ?? '',
      call.region,
      call.orgId ?? '',
      ...call.participantIds,
    ];
    return haystack.some((value) => value.toLowerCase().includes(needle));
  });
}

export interface AdminCallSummary {
  open: number;
  active: number;
  ringing: number;
  video: number;
  participants: number;
}

/** Totals over the calls that were loaded. {@code open} is the service's own count of all open calls. */
export function summarizeAdminCalls(calls: readonly AdminCallDto[], total: number): AdminCallSummary {
  let active = 0;
  let ringing = 0;
  let video = 0;
  let participants = 0;
  for (const call of calls) {
    if (call.status === 'ACTIVE') active += 1;
    else ringing += 1;
    if (call.type === 'VIDEO') video += 1;
    participants += call.participantIds.length;
  }
  return { open: Math.max(total, calls.length), active, ringing, video, participants };
}

/** "45s", "12m", "1h 05m": how long ago {@code startedAt} was. */
export function formatElapsed(startedAt: string, nowMs: number): string {
  const started = Date.parse(startedAt);
  if (Number.isNaN(started)) return '—';
  const seconds = Math.max(0, Math.floor((nowMs - started) / 1000));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  return `${hours}h ${String(minutes % 60).padStart(2, '0')}m`;
}

/** A call has rung this long without anyone answering: likely about to be ended as NO_ANSWER. */
export const LONG_RINGING_MS = 60_000;

export function isLongRinging(call: AdminCallDto, nowMs: number): boolean {
  const started = Date.parse(call.startedAt);
  return call.status === 'RINGING' && !Number.isNaN(started) && nowMs - started >= LONG_RINGING_MS;
}

/** "IN-KL · org-1", or just the region when the caller has no organization. */
export function describeCallScope(call: Pick<AdminCallDto, 'region' | 'orgId'>): string {
  return call.orgId ? `${call.region} · ${call.orgId}` : call.region;
}

/** "abcd1234…" for long IDs in narrow cells; the full ID is in the title and inspect view. */
export function shortId(id: string, length = 8): string {
  return id.length > length ? `${id.slice(0, length)}…` : id;
}
