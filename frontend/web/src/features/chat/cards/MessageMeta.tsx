import { Icon } from '../../../components/ui/index.ts';
import { clockTime } from '../chatDisplay.ts';
import type { MessageCardProps } from './types.ts';

/** "edited", the time and the ticks, in the corner of a bubble. */
export function MessageMeta({
  message,
  own,
  read,
  className = '',
}: Pick<MessageCardProps, 'message' | 'own' | 'read'> & { className?: string }) {
  return (
    <span className={`cu-chat-msg-meta ${className}`.trim()}>
      {!message.deleted && message.editedAt && <span className="cu-chat-edited">edited</span>}
      <time dateTime={message.createdAt}>{clockTime(message.createdAt)}</time>
      {own && !message.deleted && (
        <span className="cu-chat-tick" title={read ? 'Read by everyone' : 'Sent'}>
          <Icon name={read ? 'checks' : 'check'} size={16} />
          <span className="cu-sr-only">{read ? 'Read by everyone' : 'Sent'}</span>
        </span>
      )}
    </span>
  );
}
