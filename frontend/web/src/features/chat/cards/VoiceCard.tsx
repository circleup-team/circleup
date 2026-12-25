import { PreviewCard } from './PreviewCard.tsx';
import type { MessageCardProps } from './types.ts';

export function VoiceCard(props: MessageCardProps) {
  return <PreviewCard {...props} icon="mic" label="Voice message" />;
}
