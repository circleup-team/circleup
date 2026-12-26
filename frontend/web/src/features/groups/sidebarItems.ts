import type { GroupSort } from '../../shared/preferences/index.ts';
import type { DirectChatDto } from '../chat/types.ts';
import type { GroupPreviews } from './groupPreviews.ts';
import type { ContactDto, GroupDto } from './types.ts';

export type SidebarConversationItem =
  | {
      kind: 'group';
      id: string;
      name: string;
      createdAt: string;
      updatedAt?: string | null;
      group: GroupDto;
    }
  | {
      kind: 'direct';
      id: string;
      name: string;
      peerUserId: string;
      createdAt: string;
      updatedAt?: string | null;
      chat: DirectChatDto;
    };

function compareIsoDesc(a: string, b: string): number {
  return Date.parse(b) - Date.parse(a);
}

/** Returns the latest message timestamp or fallback updated/created timestamp for a row. */
export function rowActivityTime(
  item: Pick<SidebarConversationItem, 'id' | 'createdAt' | 'updatedAt'>,
  previews: GroupPreviews,
): string {
  return previews[item.id]?.last?.createdAt ?? item.updatedAt ?? item.createdAt;
}

/** Resolves the peer name for a direct conversation from contacts when available. */
export function resolveDirectPeerName(
  chat: DirectChatDto,
  contactsById: ReadonlyMap<string, ContactDto>,
): string {
  return contactsById.get(chat.peerUserId)?.displayName ?? 'Direct chat';
}

/**
 * Merges groups and direct chats into one list sorted by most recent message (or name when
 * requested). Server search already filters groups; this also filters direct chats client-side.
 */
export function buildUnifiedSidebarItems(
  groups: readonly GroupDto[],
  directChats: readonly DirectChatDto[],
  contactsById: ReadonlyMap<string, ContactDto>,
  previews: GroupPreviews,
  sort: GroupSort,
  search: string,
): SidebarConversationItem[] {
  const normalizedQuery = search.trim().toLowerCase();

  const groupItems: SidebarConversationItem[] = groups.map((group) => ({
    kind: 'group',
    id: group.id,
    name: group.name,
    createdAt: group.createdAt,
    updatedAt: group.updatedAt,
    group,
  }));

  const directItems: SidebarConversationItem[] = directChats
    .map((chat) => {
      const name = resolveDirectPeerName(chat, contactsById);
      return {
        kind: 'direct' as const,
        id: chat.conversationId,
        name,
        peerUserId: chat.peerUserId,
        createdAt: chat.createdAt,
        updatedAt: chat.createdAt,
        chat,
      };
    })
    .filter((item) => {
      if (!normalizedQuery) return true;
      const lastBody = previews[item.id]?.last?.body ?? '';
      return (
        item.name.toLowerCase().includes(normalizedQuery) ||
        lastBody.toLowerCase().includes(normalizedQuery)
      );
    });

  const combined = [...groupItems, ...directItems];
  combined.sort((a, b) => {
    if (sort === 'name') {
      const byName = a.name.localeCompare(b.name);
      if (byName !== 0) return byName;
      return compareIsoDesc(a.createdAt, b.createdAt);
    }
    const timeA = rowActivityTime(a, previews);
    const timeB = rowActivityTime(b, previews);
    const byActivity = compareIsoDesc(timeA, timeB);
    if (byActivity !== 0) return byActivity;
    const byCreated = compareIsoDesc(a.createdAt, b.createdAt);
    if (byCreated !== 0) return byCreated;
    return a.name.localeCompare(b.name);
  });
  return combined;
}
