import { PreviewCard } from './PreviewCard.tsx';
import type { MessageCardProps } from './types.ts';

export function PaymentCard(props: MessageCardProps) {
  return <PreviewCard {...props} icon="card" label="Payment" />;
}
