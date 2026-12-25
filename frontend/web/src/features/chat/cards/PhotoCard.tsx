import { PreviewCard } from './PreviewCard.tsx';
import type { MessageCardProps } from './types.ts';

export function PhotoCard(props: MessageCardProps) {
  return <PreviewCard {...props} icon="image" label="Photo" />;
}
