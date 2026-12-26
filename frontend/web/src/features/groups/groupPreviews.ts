import { callTitle, messagePreviewText } from '../chat/chatLogic.ts';
import type { ChatMessageDto } from '../chat/types.ts';
import type { GroupDto } from './types.ts';
import { formatClock } from '../../shared/preferences/index.ts';

export interface GroupPreview {
  unread: number;
  /** Null when the group has no messages yet; undefined while it is not known. */
  last?: ChatMessageDto | null;
}

export type GroupPreviews = Readonly<Record<string, GroupPreview>>;

/** When something last happened in a group: its newest message, or its last edit without one. */
export function activityTime(group: GroupDto, preview: GroupPreview | undefined): string {
  return preview?.last?.createdAt ?? group.updatedAt;
}

/** Most recent first. */
export function sortByActivity(groups: readonly GroupDto[], previews: GroupPreviews): GroupDto[] {
  return [...groups].sort(
    (a, b) => Date.parse(activityTime(b, previews[b.id])) - Date.parse(activityTime(a, previews[a.id])),
  );
}

/** "14:05" today, "Mon" within the last week, else "24.12.26". */
export function formatListTime(iso: string, now: Date = new Date()): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const two = (value: number) => String(value).padStart(2, '0');
  const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  if (date.getTime() >= midnight) return formatClock(date);
  if (date.getTime() >= midnight - 6 * 86_400_000) return date.toLocaleDateString('en-GB', { weekday: 'short' });
  return `${two(date.getDate())}.${two(date.getMonth() + 1)}.${two(date.getFullYear() % 100)}`;
}

/** The grey line under the group's name. */
export function previewText(preview: GroupPreview | undefined, currentUserId: string | undefined): string {
  if (!preview || preview.last === undefined) return '';
  if (!preview.last) return 'No messages yet';
  const { call, deleted, senderId } = preview.last;
  if (call && !deleted) return callTitle(call, senderId === currentUserId);
  const text = messagePreviewText(preview.last);
  return preview.last.senderId && preview.last.senderId === currentUserId ? `You: ${text}` : text;
}
