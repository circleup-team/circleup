import { formatMessageTime } from './chatLogic.ts';
import type { ChatMessageDto } from './types.ts';

export interface MessageRow {
  message: ChatMessageDto;
  /** Set on the first message of a day: "Today", "24 December". */
  dayLabel: string | null;
  /** First and last of a run by the same sender: the name goes on the first, the avatar on the last. */
  first: boolean;
  last: boolean;
}

function dayKey(date: Date): string {
  return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
}

/** "Today", "Yesterday", "24 December", or "24 December 2025" for another year. */
export function formatDayLabel(iso: string, now: Date = new Date()): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  if (dayKey(date) === dayKey(now)) return 'Today';
  if (dayKey(date) === dayKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1))) return 'Yesterday';
  return date.toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'long',
    ...(date.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }),
  });
}

/** The time inside a bubble; the day is on the pill above. */
export function clockTime(iso: string): string {
  return formatMessageTime(iso, new Date(iso));
}

/** How each message is drawn, given the ones around it. */
export function toMessageRows(messages: readonly ChatMessageDto[], now: Date = new Date()): MessageRow[] {
  const joins = (a: ChatMessageDto | undefined, b: ChatMessageDto | undefined) =>
    Boolean(a && b) &&
    a!.type !== 'SYSTEM' &&
    b!.type !== 'SYSTEM' &&
    a!.senderId === b!.senderId &&
    dayKey(new Date(a!.createdAt)) === dayKey(new Date(b!.createdAt));

  return messages.map((message, index) => {
    const previous = messages[index - 1];
    const newDay = !previous || dayKey(new Date(previous.createdAt)) !== dayKey(new Date(message.createdAt));
    return {
      message,
      dayLabel: newDay ? formatDayLabel(message.createdAt, now) : null,
      first: !joins(previous, message),
      last: !joins(message, messages[index + 1]),
    };
  });
}

/** Loaded messages whose text contains {@code query}, newest first. */
export function findInMessages(messages: readonly ChatMessageDto[], query: string): ChatMessageDto[] {
  const wanted = query.trim().toLocaleLowerCase();
  if (!wanted) return [];
  return messages
    .filter(
      (message) =>
        message.type !== 'SYSTEM' &&
        !message.deleted &&
        (message.body?.toLocaleLowerCase().includes(wanted) ||
          message.attachment?.fileName?.toLocaleLowerCase().includes(wanted)),
    )
    .reverse();
}

/** The web addresses in a text, each once; only http and https, so nothing else becomes a link. */
export function linksIn(text: string): string[] {
  const found = (text.match(/\bhttps?:\/\/[^\s<>"']+/gi) ?? [])
    .map((link) => link.replace(/[.,;:!?)\]}]+$/, ''))
    .filter((link) => URL.canParse(link));
  return [...new Set(found)];
}

/** "December", or "December 2025" for another year, over the messages of that month; keeps their order. */
export function sharedByMonth(
  messages: readonly ChatMessageDto[],
  now: Date = new Date(),
): { month: string; items: ChatMessageDto[] }[] {
  const months: { month: string; items: ChatMessageDto[] }[] = [];
  for (const message of messages) {
    const date = new Date(message.createdAt);
    const month = date.toLocaleDateString('en-GB', {
      month: 'long',
      ...(date.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }),
    });
    const last = months[months.length - 1];
    if (last?.month === month) last.items.push(message);
    else months.push({ month, items: [message] });
  }
  return months;
}
