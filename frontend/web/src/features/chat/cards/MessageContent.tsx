import type { ComponentType } from 'react';
import type { ChatMessageType } from '../types.ts';
import { CallCard } from './CallCard.tsx';
import { EventCard } from './EventCard.tsx';
import { ExpenseCard } from './ExpenseCard.tsx';
import { FileCard } from './FileCard.tsx';
import { LocationCard } from './LocationCard.tsx';
import { PaymentCard } from './PaymentCard.tsx';
import { PhotoCard } from './PhotoCard.tsx';
import { PollCard } from './PollCard.tsx';
import { TextMessage } from './TextMessage.tsx';
import type { MessageCardProps } from './types.ts';
import { VoiceCard } from './VoiceCard.tsx';

/** One component per type, each in its own file: build a card there, not here. */
const CARDS: Record<Exclude<ChatMessageType, 'SYSTEM'>, ComponentType<MessageCardProps>> = {
  TEXT: TextMessage,
  PHOTO: PhotoCard,
  VOICE: VoiceCard,
  FILE: FileCard,
  POLL: PollCard,
  EXPENSE: ExpenseCard,
  EVENT: EventCard,
  LOCATION: LocationCard,
  PAYMENT: PaymentCard,
  CALL: CallCard,
};

/** What is inside a member's bubble. A type this version does not know shows its preview as text. */
export function MessageContent(props: MessageCardProps) {
  const { type, deleted } = props.message;
  const Card = deleted || type === 'SYSTEM' ? TextMessage : (CARDS[type] ?? TextMessage);
  return <Card {...props} />;
}
