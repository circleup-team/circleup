import type { ChatEvents } from '../../events/useChatEvents.ts';
import type { RsvpResponse } from '../../events/types.ts';
import type { Settlement } from '../../expenses/expensesClient.ts';
import type { GroupExpenses } from '../../expenses/useGroupExpenses.ts';
import type { PaymentRuleState } from '../../payments/onlinePayments.ts';
import type { ChatMessageDto } from '../types.ts';

/** What a card needs from the app to load its live data and to open other parts of the group. */
export interface CardHost {
  currentUserId: string | null;
  memberName: (userId: string) => string;
  authorizedFetch: (path: string, init?: RequestInit) => Promise<Response>;
  /** Base URL of the CircleUp gateway, for live WebSocket subscriptions inside cards. */
  apiBaseUrl?: string;
  /** Current access token, for live WebSocket subscriptions inside cards. */
  accessToken?: string | null;
  /** The group's expenses, kept up to date while the chat is open; null until loaded. */
  expenses?: GroupExpenses | null;
  /** Whether the user may pay online; the same rule Balances shows. */
  paymentRule?: PaymentRuleState;
  /** Starts paying what the user still owes on this expense. */
  onPayExpense?: (expenseId: string) => void;
  /** Opens one expense: who has paid, marking shares as paid, reminders. */
  onOpenExpense?: (expenseId: string) => void;
  /** Opens the group's Map tab (the location card). */
  onOpenLocation?: () => void;
  /** The chat's events, kept up to date while it is open; null until loaded. */
  events?: ChatEvents | null;
  /** Saves the user's answer; rejects when it could not be saved. */
  onAnswerEvent?: (eventId: string, response: RsvpResponse) => Promise<void>;
  onOpenEvent?: (eventId: string) => void;
  /** Payments between the members by ID; null until loaded. */
  payments?: ReadonlyMap<string, Settlement> | null;
  /** Calls the other person of a personal chat again. */
  onCall?: (video: boolean) => void;
  /** Marks a one-time media message as opened by the signed-in recipient. */
  onViewOnceOpened?: (messageId: string) => void;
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
