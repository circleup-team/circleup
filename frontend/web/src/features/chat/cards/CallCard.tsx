import { Icon } from '../../../components/ui/index.ts';
import { useCallEntry } from '../../calls/useCallEntry.ts';
import { callDuration, callTitle } from '../chatLogic.ts';
import { MessageMeta } from './MessageMeta.tsx';
import { PreviewCard } from './PreviewCard.tsx';
import type { MessageCardProps } from './types.ts';

/** A call of a personal chat: how it went, how long it was, and a button to call back. */
export function CallCard(props: MessageCardProps) {
  const { message, own, read, host, chatEnabled } = props;
  const { call } = message;
  const callEntry = useCallEntry();
  if (!call) return <PreviewCard {...props} icon="phone" label="Call" />;
  const answered = call.outcome === 'ANSWERED';
  const duration = answered && call.durationSeconds ? callDuration(call.durationSeconds) : null;
  const actionLabel = callEntry.inCall ? callEntry.returnLabel : 'Call again';
  const text = (
    <span className="cu-chat-card-text">
      <strong>{callTitle(call, own)}</strong>
      <span className={answered ? 'cu-chat-call-line' : 'cu-chat-call-line cu-chat-call-failed'}>
        <Icon name={own ? 'arrowUpRight' : 'arrowDownLeft'} size={15} />
        {callEntry.inCall
          ? callEntry.returnLabel
          : duration ?? (own && call.outcome === 'MISSED' ? 'No answer' : answered ? 'Answered' : 'Not connected')}
      </span>
    </span>
  );
  const icon = (
    <span className="cu-chat-card-icon">
      <Icon name={call.video ? 'video' : 'phone'} size={22} />
    </span>
  );
  return (
    <div className="cu-chat-card cu-chat-call">
      {(callEntry.inCall || (host?.onCall && chatEnabled)) ? (
        <button
          type="button"
          className="cu-chat-call-again"
          aria-label={callEntry.inCall ? callEntry.returnLabel : `${callTitle(call, own)}${duration ? `, ${duration}` : ''}. Call again`}
          title={actionLabel}
          onClick={() => (callEntry.inCall ? callEntry.returnToCall() : host?.onCall?.(call.video))}
        >
          {text}
          {icon}
        </button>
      ) : (
        <div className="cu-chat-call-again">
          {text}
          {icon}
        </div>
      )}
      <MessageMeta message={message} own={own} read={read} className="cu-chat-card-meta" />
    </div>
  );
}
