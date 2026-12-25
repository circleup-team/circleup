import { PreviewCard } from './PreviewCard.tsx';
import type { MessageCardProps } from './types.ts';

export function EventCard(props: MessageCardProps) {
  return <PreviewCard {...props} icon="calendar" label="Event" />;
}
