import type { GroupMemberDto } from '../groups/types.ts';

/** userId → name to show in the call, from the group's member list. */
export function buildDisplayNames(
  members: readonly GroupMemberDto[],
  self?: { id: string; name: string } | null,
): Map<string, string> {
  const names = new Map<string, string>();
  for (const member of members) {
    const name = member.displayName?.replace(/\s*\(You\)\s*$/, '').trim();
    if (name) {
      names.set(member.userId, name);
    }
  }
  if (self?.id && self.name?.trim()) {
    names.set(self.id, self.name.trim());
  }
  return names;
}

export function displayNameFor(userId: string, names: ReadonlyMap<string, string>, selfId?: string | null): string {
  const known = names.get(userId);
  const base = known ?? `Member ${userId.slice(0, 8)}`;
  return selfId && userId === selfId ? `${base} (You)` : base;
}

/** "Riya Patel" → "RP", "Member 1a2b3c4d" → "M1". */
export function initialsFor(name: string): string {
  const parts = name.replace(/\(You\)/, '').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) {
    return '?';
  }
  const first = parts[0]!.charAt(0);
  const last = parts.length > 1 ? parts[parts.length - 1]!.charAt(0) : '';
  return `${first}${last}`.toUpperCase();
}
