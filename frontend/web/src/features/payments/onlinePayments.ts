import type { PaymentRuleValues } from './paymentsClient.ts';

/** The payment rule that applies to the user; null while it loads, 'unavailable' if it could not be read. */
export type PaymentRuleState = PaymentRuleValues | 'unavailable' | null;

export const PAYMENTS_DISABLED = 'Online payments are currently disabled for your account.';
export const PAYMENTS_UNAVAILABLE = 'Online payments unavailable';
export const OVER_PAYMENT_LIMIT = 'Over online payment limit';

export interface OnlinePayment {
  allowed: boolean;
  /** Why not, for the user; null when allowed or not known yet. */
  reason: string | null;
}

/**
 * Whether the user can pay this debt online. Balances and the expense card both ask here, so they
 * always agree. Payment Service checks the same rule again when an order is made.
 */
export function onlinePayment(rule: PaymentRuleState, amount: number, currency = 'INR'): OnlinePayment {
  if (rule === null) return { allowed: false, reason: null };
  if (rule === 'unavailable') return { allowed: false, reason: PAYMENTS_UNAVAILABLE };
  if (!rule.paymentsEnabled) return { allowed: false, reason: PAYMENTS_DISABLED };
  if (currency !== 'INR') return { allowed: false, reason: 'Online payments are only available in INR.' };
  if (Math.round(amount * 100) > rule.maxAmountPaise) return { allowed: false, reason: OVER_PAYMENT_LIMIT };
  return { allowed: true, reason: null };
}
