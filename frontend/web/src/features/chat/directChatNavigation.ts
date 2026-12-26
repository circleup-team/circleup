import { emitGroupListEvent } from '../groups/groupListEvents.ts';
import { createChatClient, type AuthorizedFetch } from './chatClient.ts';
import type { DirectChatDto } from './types.ts';

/** What of a personal chat is open; each has a path of its own. */
export type DirectChatView = 'chat' | 'info' | 'expenses' | 'payments' | 'events' | 'map' | 'media' | 'videos' | 'folders';

export function directChatPath(conversationId: string, view: DirectChatView = 'chat'): string {
  const path = `/chats/${encodeURIComponent(conversationId)}`;
  return view === 'chat' ? path : `${path}/${view}`;
}

/** Opens (or creates) the 1:1 direct conversation with {@code targetUserId} and navigates to it. */
export async function openDirectChatWithUser(
  authorizedFetch: AuthorizedFetch,
  apiBaseUrl: string,
  targetUserId: string,
  navigate: (path: string) => void,
): Promise<DirectChatDto> {
  const chat = await createChatClient(authorizedFetch, apiBaseUrl).openDirectChat(targetUserId);
  emitGroupListEvent({ type: 'groups-changed' });
  navigate(directChatPath(chat.conversationId));
  return chat;
}
