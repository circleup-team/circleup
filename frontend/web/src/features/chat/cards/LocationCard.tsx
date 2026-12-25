import { PreviewCard } from './PreviewCard.tsx';
import type { MessageCardProps } from './types.ts';

export function LocationCard(props: MessageCardProps) {
  return <PreviewCard {...props} icon="pin" label="Location" />;
}
