import { Icon, type IconName } from '../../../components/ui/index.ts';
import { MessageMeta } from './MessageMeta.tsx';
import type { MessageCardProps } from './types.ts';

/** An icon, what it is, and the preview stored with the message. Needs nothing from the owning service. */
export function PreviewCard({
  message,
  own,
  read,
  icon,
  label,
}: MessageCardProps & { icon: IconName; label: string }) {
  return (
    <div className="cu-chat-card">
      <span className="cu-chat-card-icon">
        <Icon name={icon} size={22} />
      </span>
      <div className="cu-chat-card-text">
        <strong>{label}</strong>
        <span>{message.body}</span>
      </div>
      <MessageMeta message={message} own={own} read={read} className="cu-chat-card-meta" />
    </div>
  );
}
