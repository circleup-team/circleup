import { Icon } from '../../../components/ui/index.ts';
import { isFlagOn } from '../../../shared/flags/index.ts';
import type { Settlement } from '../../expenses/expensesClient.ts';
import { MessageMeta } from './MessageMeta.tsx';
import { PreviewCard } from './PreviewCard.tsx';
import type { CardHost, MessageCardProps } from './types.ts';

/** Who paid whom and how much. */
export function PaymentCard(props: MessageCardProps) {
  const { message, host } = props;
  const payment = message.referenceId ? host?.payments?.get(message.referenceId) : undefined;
  if (!host || !payment || !isFlagOn('FEATURE_PAYMENT_CARDS')) {
    return <PreviewCard {...props} icon="card" label="Payment" />;
  }
  return <PaymentCardView {...props} host={host} payment={payment} />;
}

export function PaymentCardView({
  message,
  own,
  read,
  host,
  payment,
}: MessageCardProps & { host: CardHost; payment: Settlement }) {
  const { currentUserId, memberName } = host;
  const payer = payment.fromUserId === currentUserId ? 'You' : memberName(payment.fromUserId);
  const payee = payment.toUserId === currentUserId ? 'you' : memberName(payment.toUserId);
  return (
    <div className="cu-chat-card cu-chat-payment">
      <span className="cu-chat-card-icon">
        <Icon name="card" size={22} />
      </span>
      <div className="cu-chat-card-text">
        <span>
          {payer} paid {payee}
        </span>
        <strong className="cu-chat-expense-total">
          {new Intl.NumberFormat('en-IN', { style: 'currency', currency: payment.currency }).format(payment.amount)}
        </strong>
        <span className="cu-chat-payment-done">
          <Icon name="check" size={15} /> Payment recorded
        </span>
      </div>
      <MessageMeta message={message} own={own} read={read} className="cu-chat-card-meta" />
    </div>
  );
}
