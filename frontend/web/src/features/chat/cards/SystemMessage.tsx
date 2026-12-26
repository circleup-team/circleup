import { clockTime } from '../chatDisplay.ts';
import type { ChatMessageDto } from '../types.ts';

/** A line from CircleUp itself. It has no bubble, so it is a whole row of the list. */
export function SystemMessage({ message }: { message: ChatMessageDto }) {
  return (
    <li className="cu-chat-system">
      <span>{message.deleted ? 'Message deleted' : message.body}</span>
      <time dateTime={message.createdAt}>{clockTime(message.createdAt)}</time>
    </li>
  );
}
