import { PreviewCard } from './PreviewCard.tsx';
import type { MessageCardProps } from './types.ts';

export function FileCard(props: MessageCardProps) {
  return <PreviewCard {...props} icon="file" label="File" />;
}
