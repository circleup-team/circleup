import { emitGroupListEvent } from '../groups/groupListEvents.ts';
import { createChatClient, type AuthorizedFetch } from './chatClient.ts';
import type { DirectChatDto } from './types.ts';

/** Opens (or creates) the 1:1 direct conversation with {@code targetUserId} and navigates to it. */
export async function openDirectChatWithUser(
  authorizedFetch: AuthorizedFetch,
  apiBaseUrl: string,
  targetUserId: string,
  navigate: (path: string) => void,
): Promise<DirectChatDto> {
  const chat = await createChatClient(authorizedFetch, apiBaseUrl).openDirectChat(targetUserId);
  emitGroupListEvent({ type: 'groups-changed' });
  navigate(`/chats/${encodeURIComponent(chat.conversationId)}`);
  return chat;
}
