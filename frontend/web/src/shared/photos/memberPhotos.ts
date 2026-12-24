import { createContext } from 'react';

/** userId → photo address of the members of the open group. */
export const MemberPhotosContext = createContext<ReadonlyMap<string, string>>(new Map());

export function memberPhotos(
  members: readonly { userId: string; avatarUrl?: string | null }[],
): ReadonlyMap<string, string> {
  return new Map(members.flatMap(({ userId, avatarUrl }) => (avatarUrl ? [[userId, avatarUrl] as const] : [])));
}
