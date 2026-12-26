import type { MemberPresenceDto } from './types.ts';

/** Online and last seen of a group's members, by user ID; empty while it is not known. */
export type GroupPresence = ReadonlyMap<string, MemberPresenceDto>;

/** "online", "last seen 5 minutes ago" ...; null when nothing is known about the member. */
export function presenceLabel(presence: MemberPresenceDto | undefined, now: Date = new Date()): string | null {
  if (!presence) return null;
  if (presence.hidden) return 'last seen hidden';
  if (presence.online) return 'online';
  return presence.lastSeenAt ? `last seen ${timeAgo(presence.lastSeenAt, now)}` : 'last seen a long time ago';
}

/** "just now", "5 minutes ago", "at 09:05", "yesterday at 23:30", "3 Dec". */
export function timeAgo(at: string, now: Date = new Date()): string {
  const seen = new Date(at);
  const minutes = Math.floor((now.getTime() - seen.getTime()) / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} ${minutes === 1 ? 'minute' : 'minutes'} ago`;
  const time = `${String(seen.getHours()).padStart(2, '0')}:${String(seen.getMinutes()).padStart(2, '0')}`;
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (seen >= today) return `at ${time}`;
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  if (seen >= yesterday) return `yesterday at ${time}`;
  const month = seen.toLocaleString('en-GB', { month: 'short' });
  const year = seen.getFullYear() === now.getFullYear() ? '' : ` ${seen.getFullYear()}`;
  return `${seen.getDate()} ${month}${year}`;
}

/** "3 members, 2 online"; the online part only when someone besides you is. */
export function membersLabel(memberCount: number, presence: GroupPresence): string {
  const online = [...presence.values()].filter((member) => member.online).length;
  return `${memberCount} ${memberCount === 1 ? 'member' : 'members'}${online > 1 ? `, ${online} online` : ''}`;
}
