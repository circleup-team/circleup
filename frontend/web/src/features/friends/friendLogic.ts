import { emailProblem } from '../../shared/auth/errorMapping.ts';
import { DEFAULT_COUNTRY, fullPhoneNumber, phoneProblem } from '../../shared/auth/phoneNumber.ts';
import type { FriendAccessDto, FriendRequestTarget, FriendSuggestionDto } from './types.ts';

/** What was typed into "Email or phone number": whom to ask, or what is wrong with it. */
export function parseContact(typed: string): { target: FriendRequestTarget } | { problem: string } {
  const contact = typed.trim();
  if (!contact) return { problem: 'Enter an email address or a phone number.' };
  if (/[@a-z]/i.test(contact)) {
    const problem = emailProblem(contact);
    return problem ? { problem } : { target: { email: contact } };
  }
  const problem = phoneProblem(DEFAULT_COUNTRY, contact);
  return problem ? { problem } : { target: { phone: fullPhoneNumber(DEFAULT_COUNTRY, contact) } };
}

/** Why someone cannot be messaged or called, or null when both are possible. */
export function refusalText(
  name: string,
  access: Pick<FriendAccessDto, 'canMessage' | 'canCall' | 'blocked'> | undefined,
): string | null {
  if (!access || (access.canMessage && access.canCall)) return null;
  if (access.blocked) return `You cannot message or call ${name}`;
  if (access.canCall) return `${name} only accepts messages from friends`;
  if (access.canMessage) return `${name} only accepts calls from friends`;
  return `${name} only accepts messages and calls from friends`;
}

/** "Goa trip" or "Goa trip and 2 more" */
export function sharedGroupsText({ sharedGroupName, sharedGroupCount }: FriendSuggestionDto): string {
  return sharedGroupCount > 1 ? `${sharedGroupName} and ${sharedGroupCount - 1} more` : sharedGroupName;
}
