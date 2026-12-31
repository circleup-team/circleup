import { ChatAttachmentView } from '../ChatAttachmentView.tsx';
import { MessageMeta } from './MessageMeta.tsx';
import { PreviewCard } from './PreviewCard.tsx';
import type { MessageCardProps } from './types.ts';

export function PhotoCard(props: MessageCardProps) {
  const { message, own, read } = props;
  if (!message.attachment) {
    return <PreviewCard {...props} icon="image" label="Photo" />;
  }
  const viewOnce = Boolean(message.attachment.viewOnce);
  return (
    <>
      <ChatAttachmentView
        attachment={message.attachment}
        messageId={message.messageId}
        groupId={message.groupId}
        own={own}
        caption={viewOnce ? message.body : null}
        onViewOnceOpened={props.host?.onViewOnceOpened}
      />
      <p className={viewOnce ? 'cu-chat-msg-body cu-chat-viewonce-msg-meta' : 'cu-chat-msg-body'}>
        {viewOnce ? null : message.body}
        <MessageMeta message={message} own={own} read={read} />
      </p>
    </>
  );
}
