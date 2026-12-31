import type { TypingParticipant } from '../chat/chatLogic.ts';
import type { ChatMessageDto } from '../chat/types.ts';
import type { GroupSettingsDto } from './types.ts';

/** What an open group tells the group list, so the list is right without waiting for a refresh. */
export type GroupListEvent =
  | { type: 'groups-changed' }
  | { type: 'settings'; settings: GroupSettingsDto }
  | { type: 'unread'; groupId: string; count: number }
  | { type: 'last-message'; groupId: string; message: ChatMessageDto }
  | { type: 'typing'; groupId: string; typers: readonly TypingParticipant[] };

const listeners = new Set<(event: GroupListEvent) => void>();

export function emitGroupListEvent(event: GroupListEvent) {
  listeners.forEach((listener) => listener(event));
}

export function onGroupListEvent(listener: (event: GroupListEvent) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
