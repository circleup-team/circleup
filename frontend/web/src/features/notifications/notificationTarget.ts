import type { NotificationDto } from './types.ts';

/** The page a notification opens: the invite for an invite, the group's chat for a chat message, else the group, or null. */
export function resolveNotificationTarget(
  item: Pick<NotificationDto, 'notificationType' | 'groupId' | 'data'>,
): string | null {
  if (item.notificationType === 'GROUP_INVITE' && typeof item.data?.inviteToken === 'string') {
    return `/invites/${encodeURIComponent(item.data.inviteToken)}`;
  }
  const dataConversationId =
    typeof item.data?.conversationId === 'string' ? item.data.conversationId : null;
  const callScope = typeof item.data?.callScope === 'string' ? item.data.callScope : null;
  if (
    item.notificationType === 'CHAT_MESSAGE' &&
    dataConversationId &&
    (callScope === 'DIRECT' || !item.groupId)
  ) {
    return `/chats/${encodeURIComponent(dataConversationId)}`;
  }
  const dataGroupId = typeof item.data?.groupId === 'string' ? item.data.groupId : null;
  const groupId = item.groupId ?? dataGroupId;
  if (!groupId) return null;
  const groupPath = `/groups/${encodeURIComponent(groupId)}`;
  return item.notificationType === 'CHAT_MESSAGE' ? `${groupPath}/chat` : groupPath;
}
