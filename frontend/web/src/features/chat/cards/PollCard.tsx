import { Icon } from '../../../components/ui/index.ts';
import { pollOptionPercent } from '../chatLogic.ts';
import { MessageMeta } from './MessageMeta.tsx';
import { TextMessage } from './TextMessage.tsx';
import type { MessageCardProps } from './types.ts';

/** A poll with its live counts. Chat Service owns polls, so they come with the message. */
export function PollCard(props: MessageCardProps) {
  const { message, own, read, chatEnabled, onVotePoll } = props;
  const { poll } = message;
  if (!poll) return <TextMessage {...props} />;
  return (
    <div className="cu-chat-poll">
      <div className="cu-chat-poll-question">{poll.question}</div>
      <div className="cu-chat-poll-hint">
        {poll.allowMultiple ? 'Multiple choice' : 'Single choice'}
        {poll.closed ? ' · Closed' : ''}
      </div>
      <div className="cu-chat-poll-options" role="group" aria-label={poll.question}>
        {poll.options.map((option) => {
          const pct = pollOptionPercent(option.voteCount, poll.totalVotes);
          const interactive = Boolean(onVotePoll) && !poll.closed && chatEnabled;
          return (
            <button
              key={option.id}
              type="button"
              disabled={!interactive}
              aria-pressed={option.votedByMe}
              className={['cu-chat-poll-option', option.votedByMe ? 'cu-chat-poll-option-voted' : '']
                .filter(Boolean)
                .join(' ')}
              onClick={() => onVotePoll?.(message, option.id)}
            >
              <span className="cu-chat-poll-bar" aria-hidden="true" style={{ width: `${pct}%` }} />
              <span className="cu-chat-poll-option-content">
                <span
                  className={[
                    'cu-chat-poll-check',
                    poll.allowMultiple ? 'cu-chat-poll-check-multi' : 'cu-chat-poll-check-single',
                  ].join(' ')}
                  aria-hidden="true"
                >
                  {option.votedByMe && <Icon name="check" size={12} />}
                </span>
                <span className="cu-chat-poll-label">{option.label}</span>
                <span className="cu-chat-poll-stats">
                  <span className="cu-chat-poll-pct">{pct}%</span>
                  <span className="cu-chat-poll-votes">{option.voteCount}</span>
                </span>
              </span>
            </button>
          );
        })}
      </div>
      <div className="cu-chat-poll-footer">
        <span className="cu-chat-poll-total">
          {poll.totalVotes} {poll.totalVotes === 1 ? 'vote' : 'votes'}
        </span>
        <MessageMeta message={message} own={own} read={read} className="cu-chat-poll-meta" />
      </div>
    </div>
  );
}
