import { PreviewCard } from './PreviewCard.tsx';
import type { MessageCardProps } from './types.ts';

export function ExpenseCard(props: MessageCardProps) {
  return <PreviewCard {...props} icon="receipt" label="Expense" />;
}
