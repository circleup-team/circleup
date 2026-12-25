import { ChatAttachmentView } from '../ChatAttachmentView.tsx';
import { MessageMeta } from './MessageMeta.tsx';
import { PreviewCard } from './PreviewCard.tsx';
import type { MessageCardProps } from './types.ts';

export function PhotoCard(props: MessageCardProps) {
  const { message, own, read } = props;
  if (!message.attachment) {
    return <PreviewCard {...props} icon="image" label="Photo" />;
  }
  return (
    <>
      <ChatAttachmentView attachment={message.attachment} />
      <p className="cu-chat-msg-body">
        {message.body}
        <MessageMeta message={message} own={own} read={read} />
      </p>
    </>
  );
}
