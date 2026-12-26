import { MessageMeta } from './MessageMeta.tsx';
import type { MessageCardProps } from './types.ts';

/** A TEXT message, and any message once it is deleted. */
export function TextMessage({ message, own, read }: MessageCardProps) {
  return (
    <p className="cu-chat-msg-body">
      {message.deleted ? 'Message deleted' : message.body}
      <MessageMeta message={message} own={own} read={read} />
    </p>
  );
}
