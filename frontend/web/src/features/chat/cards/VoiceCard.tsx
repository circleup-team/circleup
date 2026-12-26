import { VoiceMessage } from '../VoiceMessage.tsx';
import { MessageMeta } from './MessageMeta.tsx';
import { PreviewCard } from './PreviewCard.tsx';
import type { MessageCardProps } from './types.ts';

export function VoiceCard(props: MessageCardProps) {
  const { message, own, read } = props;
  if (!message.attachment) {
    return <PreviewCard {...props} icon="mic" label="Voice message" />;
  }
  return (
    <>
      <VoiceMessage attachment={message.attachment} />
      <p className="cu-chat-msg-body">
        {message.body}
        <MessageMeta message={message} own={own} read={read} />
      </p>
    </>
  );
}
