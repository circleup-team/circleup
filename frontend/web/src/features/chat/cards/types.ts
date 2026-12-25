import type { GroupExpenses } from '../../expenses/useGroupExpenses.ts';
import type { PaymentRuleState } from '../../payments/onlinePayments.ts';
import type { ChatMessageDto } from '../types.ts';

/** What a card needs from the app to load its live data and to open other parts of the group. */
export interface CardHost {
  currentUserId: string | null;
  memberName: (userId: string) => string;
  authorizedFetch: (path: string, init?: RequestInit) => Promise<Response>;
  /** The group's expenses, kept up to date while the chat is open; null until loaded. */
  expenses?: GroupExpenses | null;
  /** Whether the user may pay online; the same rule Balances shows. */
  paymentRule?: PaymentRuleState;
  /** Opens "Settle up" in Expenses at what the user owes this member. */
  onSettleUp?: (payeeId: string) => void;
}

/** What every message component gets. Load anything else in the card itself. */
export interface MessageCardProps {
  message: ChatMessageDto;
  /** Written by the signed-in user. */
  own: boolean;
  /** Read by every other member; always false for other people's messages. */
  read: boolean;
  /** Members can send here (R-CHAT-1); without it a card is read only. */
  chatEnabled: boolean;
  /** Absent where a card cannot load anything; it then shows its preview. */
  host?: CardHost;
  /** Records or toggles a vote on a poll option. */
  onVotePoll?: (message: ChatMessageDto, optionId: string) => void;
}
