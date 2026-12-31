import { isFlagOn } from '../../shared/flags/index.ts';

const KEY = 'cyou.onboarding';

/** Set from signing up until the steps after it are finished; the server keeps that they are. */
export interface PendingOnboarding {
  userId: string;
  /** Came through an invite link and answered it: only the friends step is left. */
  viaInvite?: boolean;
  /** The group joined through that link; opened at the end. */
  groupId?: string;
}

function storage(): Storage | null {
  try {
    return typeof sessionStorage === 'undefined' ? null : sessionStorage;
  } catch {
    return null;
  }
}

/** Call when an account was just created. */
export function beginOnboarding(userId: string): void {
  if (isFlagOn('FEATURE_FRIENDS')) storage()?.setItem(KEY, JSON.stringify({ userId } satisfies PendingOnboarding));
}

export function pendingOnboarding(userId: string | undefined): PendingOnboarding | null {
  try {
    const pending = JSON.parse(storage()?.getItem(KEY) ?? 'null') as PendingOnboarding | null;
    return pending && pending.userId === userId ? pending : null;
  } catch {
    return null;
  }
}

/** The invite was accepted; {@code groupId} is left out while the owner still has to approve. */
export function onboardingInviteAccepted(userId: string, groupId?: string): void {
  storage()?.setItem(KEY, JSON.stringify({ userId, viaInvite: true, groupId } satisfies PendingOnboarding));
}

export function endOnboarding(): void {
  storage()?.removeItem(KEY);
}

/** Where someone goes who has just signed in or signed up. */
export function pathAfterSignIn(userId: string): string {
  return pendingOnboarding(userId) ? '/welcome' : '/';
}

/** First what the app can do, then friends, then a group. */
export type OnboardingStep = 'tour' | 'friends' | 'group';

/** What comes after a step was finished or skipped: another step, or the page that is opened at the end. */
export function afterOnboardingStep(
  step: OnboardingStep,
  pending: PendingOnboarding | null,
): { step: OnboardingStep } | { path: string } {
  if (step === 'tour') return { step: 'friends' };
  if (step === 'friends' && !pending?.viaInvite) return { step: 'group' };
  return { path: pending?.groupId ? `/groups/${encodeURIComponent(pending.groupId)}/chat` : '/' };
}
