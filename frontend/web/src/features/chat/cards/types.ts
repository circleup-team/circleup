import type { ChatMessageDto } from '../types.ts';

/** What every message component gets. Load anything else in the card itself. */
export interface MessageCardProps {
  message: ChatMessageDto;
  /** Written by the signed-in user. */
  own: boolean;
  /** Read by every other member; always false for other people's messages. */
  read: boolean;
  /** Members can send here (R-CHAT-1); without it a card is read only. */
  chatEnabled: boolean;
  /** Records or toggles a vote on a poll option. */
  onVotePoll?: (message: ChatMessageDto, optionId: string) => void;
}
