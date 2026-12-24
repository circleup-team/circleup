import type { NotificationDto } from './types.ts';

/** The page a notification opens: the group's chat for a chat message, else the group, or null. */
export function resolveNotificationTarget(
  item: Pick<NotificationDto, 'notificationType' | 'groupId' | 'data'>,
): string | null {
  const dataGroupId = typeof item.data?.groupId === 'string' ? item.data.groupId : null;
  const groupId = item.groupId ?? dataGroupId;
  if (!groupId) return null;
  const groupPath = `/groups/${encodeURIComponent(groupId)}`;
  return item.notificationType === 'CHAT_MESSAGE' ? `${groupPath}/chat` : groupPath;
}
