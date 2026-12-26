import type { GroupPresence } from '../chat/presence.ts';
import type { GroupMemberDto } from './types.ts';

const RANK = { OWNER: 0, ADMIN: 1, MEMBER: 2 } as const;

/** The members whose name holds the query: the owner and admins first, then who is online, then by name. */
export function listMembers(
  members: readonly GroupMemberDto[],
  nameOf: (member: GroupMemberDto) => string,
  presence: GroupPresence,
  query = '',
): GroupMemberDto[] {
  const wanted = query.trim().toLowerCase();
  const offline = (member: GroupMemberDto) => (presence.get(member.userId)?.online ? 0 : 1);
  return members
    .filter((member) => nameOf(member).toLowerCase().includes(wanted))
    .sort(
      (a, b) => RANK[a.role] - RANK[b.role] || offline(a) - offline(b) || nameOf(a).localeCompare(nameOf(b)),
    );
}
