export type SplitMode = 'EQUAL' | 'AMOUNT' | 'PERCENT' | 'SHARES';

export interface Debt {
  fromUserId: string;
  toUserId: string;
  amount: number;
}

export interface SharePayment {
  id: string;
  fromUserId: string;
  toUserId: string;
  onBehalfOfUserId?: string | null;
  amount: number;
  note?: string | null;
  recordedBy?: string | null;
  createdAt?: string | null;
}

export interface SettlementRecord {
  id: string;
  groupId: string;
  fromUserId: string;
  toUserId: string;
  onBehalfOfUserId?: string | null;
  expenseId?: string | null;
  amount: number;
  currency: string;
  note?: string | null;
  recordedBy?: string | null;
  createdAt?: string | null;
}

export interface SettlementDraft {
  fromUserId?: string;
  toUserId: string;
  onBehalfOfUserId?: string | null;
  expenseId?: string | null;
  amount: number;
  note?: string | null;
}

export interface ExpenseSplit {
  id?: string;
  userId: string;
  share: number;
  /** How many shares they took, when it was split by shares. */
  shares?: number;
  /** What the member still owes on this expense overall (from group list endpoint). */
  outstanding?: number;
  paidAmount?: number;
  remainingAmount?: number;
  settled?: boolean;
  settledAt?: string | null;
  payments?: SharePayment[];
}

export interface Expense {
  id: string;
  groupId?: string;
  title: string;
  description?: string | null;
  paidBy: string;
  amount: number;
  currency: string;
  status: string;
  /** null on expenses made before it was stored. */
  splitType?: SplitMode | null;
  splits: ExpenseSplit[];
  createdAt?: string;
  updatedAt?: string;
  leftoverDistributed?: number;
}

export interface BalanceEntry {
  userId: string;
  netAmount: number;
}

export interface Balances {
  groupId?: string;
  currency: string;
  balances: BalanceEntry[];
  simplifiedDebts: Debt[];
}

export interface SplitParticipantDraft {
  userId: string;
  amount?: string;
  percent?: string;
  shares?: number;
}

export interface ExpenseDraft {
  title: string;
  description?: string | null;
  paidBy?: string;
  amount: string;
  currency?: string;
  splitType: SplitMode;
  participants: SplitParticipantDraft[];
}

export interface SplitPreview {
  amount: number;
  currency: string;
  splitType: SplitMode;
  leftoverDistributed: number;
  splits: { userId: string; share: number }[];
}

export const SPLIT_LABELS: Record<SplitMode, string> = {
  EQUAL: 'Equal',
  AMOUNT: 'Exact amounts',
  PERCENT: 'Percentages',
  SHARES: 'Shares',
};

const TWO_DECIMAL_RE = /^\d+(?:\.\d{1,2})?$/;

export function formatMoney(amount: number, currency = 'INR'): string {
  const code = (currency || 'INR').trim().toUpperCase();
  const locale = code === 'INR' ? 'en-IN' : undefined;
  try {
    return new Intl.NumberFormat(locale, { style: 'currency', currency: code }).format(amount);
  } catch {
    return `${code} ${amount.toFixed(2)}`;
  }
}

export function formatExpenseDate(iso: string | undefined | null, now: Date = new Date()): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();
  if (sameDay) return 'Today';
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  const isYesterday =
    date.getFullYear() === yesterday.getFullYear() &&
    date.getMonth() === yesterday.getMonth() &&
    date.getDate() === yesterday.getDate();
  if (isYesterday) return 'Yesterday';
  return date.toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    ...(date.getFullYear() !== now.getFullYear() ? { year: 'numeric' } : {}),
  });
}

export function parseUnits(value: string, { allowZero = false } = {}): number | null {
  const text = String(value ?? '').trim();
  if (!text || !TWO_DECIMAL_RE.test(text)) return null;
  const [whole, frac = ''] = text.split('.');
  const units = Number(whole) * 100 + Number(frac.padEnd(2, '0'));
  if (!Number.isSafeInteger(units)) return null;
  if (!allowZero && units <= 0) return null;
  return units;
}

export function unitsToAmount(units: number): number {
  return Number((units / 100).toFixed(2));
}

export interface ExpenseSummary {
  openCount: number;
  cancelledCount: number;
  totalSpent: number;
  paidByMe: number;
  myShare: number;
  myNetBalance: number;
}

export function summarizeExpenses(
  expenses: readonly Expense[],
  currentUserId: string | null | undefined,
  balances: readonly BalanceEntry[],
): ExpenseSummary {
  let openCount = 0;
  let cancelledCount = 0;
  let totalSpentUnits = 0;
  let paidByMeUnits = 0;
  let myShareUnits = 0;
  const me = currentUserId?.toLowerCase() ?? '';

  for (const expense of expenses) {
    if (expense.status === 'CANCELLED') {
      cancelledCount += 1;
      continue;
    }
    openCount += 1;
    const expUnits = Math.round(expense.amount * 100);
    totalSpentUnits += expUnits;
    if (me && expense.paidBy.toLowerCase() === me) {
      paidByMeUnits += expUnits;
    }
    if (me) {
      const ownSplit = expense.splits.find((split) => split.userId.toLowerCase() === me);
      if (ownSplit) myShareUnits += Math.round(ownSplit.share * 100);
    }
  }

  const netEntry = me ? balances.find((entry) => entry.userId.toLowerCase() === me) : undefined;
  return {
    openCount,
    cancelledCount,
    totalSpent: unitsToAmount(totalSpentUnits),
    paidByMe: unitsToAmount(paidByMeUnits),
    myShare: unitsToAmount(myShareUnits),
    myNetBalance: netEntry ? unitsToAmount(Math.round(netEntry.netAmount * 100)) : 0,
  };
}

export interface DraftSplitPreview {
  isValid: boolean;
  error: string | null;
  totalUnits: number | null;
  assignedUnits: number;
  remainingUnits: number;
  leftoverDistributed: number;
  sharesByUser: Record<string, number>;
}

/**
 * Mirrors services/expense-service/src/expenses/splitEngine.js in integer hundredths
 * so users see exact per-person shares and remaining amounts while typing.
 */
/**
 * When everyone but one person has an amount or percentage typed in, that person takes what is left.
 * Null while more people are open, when nothing is typed, or when nothing is left.
 */
export function restOfSplit(
  amountText: string,
  splitType: SplitMode,
  participantIds: readonly string[],
  typed: Readonly<Record<string, string>>,
): { userId: string; value: string } | null {
  if (splitType !== 'AMOUNT' && splitType !== 'PERCENT') return null;
  const open = participantIds.filter((userId) => !typed[userId]);
  const total = splitType === 'PERCENT' ? 10_000 : parseUnits(amountText);
  if (open.length !== 1 || participantIds.length < 2 || total === null) return null;
  let left = total;
  for (const userId of participantIds) {
    if (userId !== open[0]) left -= parseUnits(typed[userId].replace(/\.$/, ''), { allowZero: true }) ?? 0;
  }
  return left > 0 ? { userId: open[0], value: String(unitsToAmount(left)) } : null;
}

export function computeDraftSplitPreview(
  amountText: string,
  splitType: SplitMode,
  participantIds: readonly string[],
  shareInputs: Readonly<Record<string, string>>,
): DraftSplitPreview {
  const empty: DraftSplitPreview = {
    isValid: false,
    error: null,
    totalUnits: null,
    assignedUnits: 0,
    remainingUnits: 0,
    leftoverDistributed: 0,
    sharesByUser: {},
  };

  if (participantIds.length === 0) {
    return { ...empty, error: 'Select at least one person to split with.' };
  }

  const totalUnits = parseUnits(amountText);
  if (totalUnits === null) {
    const trimmed = amountText.trim();
    return {
      ...empty,
      error: trimmed ? 'Enter a valid amount greater than 0 (up to 2 decimals).' : null,
    };
  }

  if (splitType === 'EQUAL') {
    const base = Math.floor(totalUnits / participantIds.length);
    const leftover = totalUnits - base * participantIds.length;
    const sharesByUser: Record<string, number> = {};
    participantIds.forEach((userId, index) => {
      sharesByUser[userId] = unitsToAmount(base + (index < leftover ? 1 : 0));
    });
    return {
      isValid: true,
      error: null,
      totalUnits,
      assignedUnits: totalUnits,
      remainingUnits: 0,
      leftoverDistributed: unitsToAmount(leftover),
      sharesByUser,
    };
  }

  if (splitType === 'AMOUNT') {
    let sum = 0;
    let allValid = true;
    let missingInput = false;
    const sharesByUser: Record<string, number> = {};
    for (const userId of participantIds) {
      const raw = (shareInputs[userId] ?? '').trim();
      if (!raw) {
        missingInput = true;
        continue;
      }
      const units = parseUnits(raw, { allowZero: true });
      if (units === null) {
        allValid = false;
        continue;
      }
      sum += units;
      sharesByUser[userId] = unitsToAmount(units);
    }
    const remainingUnits = totalUnits - sum;
    let error: string | null = null;
    if (!allValid) {
      error = 'Each share must be 0 or more with at most 2 decimals.';
    } else if (missingInput) {
      error = 'Enter a share for every selected person.';
    } else if (remainingUnits !== 0) {
      error = remainingUnits > 0 ? 'Assigned shares are below the total.' : 'Assigned shares exceed the total.';
    }
    return {
      isValid: allValid && !missingInput && remainingUnits === 0,
      error,
      totalUnits,
      assignedUnits: sum,
      remainingUnits,
      leftoverDistributed: 0,
      sharesByUser,
    };
  }

  if (splitType === 'SHARES') {
    const weights = participantIds.map((userId) => Number(shareInputs[userId] ?? '1'));
    if (weights.some((weight) => !Number.isInteger(weight) || weight < 1 || weight > 1000)) {
      return { ...empty, totalUnits, error: 'Each person needs 1 to 1000 shares.' };
    }
    const total = weights.reduce((sum, weight) => sum + weight, 0);
    const parts = weights.map((weight, index) => ({
      index,
      units: Math.floor((totalUnits * weight) / total),
      remainder: (totalUnits * weight) % total,
    }));
    const leftover = totalUnits - parts.reduce((sum, part) => sum + part.units, 0);
    const sorted = [...parts].sort((a, b) => b.remainder - a.remainder || a.index - b.index);
    for (let i = 0; i < leftover; i += 1) sorted[i].units += 1;
    return {
      isValid: true,
      error: null,
      totalUnits,
      assignedUnits: totalUnits,
      remainingUnits: 0,
      leftoverDistributed: unitsToAmount(leftover),
      sharesByUser: Object.fromEntries(parts.map((part) => [participantIds[part.index], unitsToAmount(part.units)])),
    };
  }

  // PERCENT (hundredths of a percent; 100.00% = 10000).
  let percentSum = 0;
  let allValid = true;
  let missingInput = false;
  const parts: { index: number; userId: string; units: number; remainder: number }[] = [];

  participantIds.forEach((userId, index) => {
    const raw = (shareInputs[userId] ?? '').trim();
    if (!raw) {
      missingInput = true;
      return;
    }
    const pct = parseUnits(raw, { allowZero: true });
    if (pct === null) {
      allValid = false;
      return;
    }
    if (pct > 10000) allValid = false;
    percentSum += pct;
    const rawUnits = totalUnits * pct;
    parts.push({
      index,
      userId,
      units: Math.floor(rawUnits / 10000),
      remainder: rawUnits % 10000,
    });
  });

  const remainingUnits = 10000 - percentSum;
  const sharesByUser: Record<string, number> = {};
  let leftover = 0;

  if (allValid && !missingInput && remainingUnits === 0) {
    const used = parts.reduce((acc, item) => acc + item.units, 0);
    leftover = totalUnits - used;
    const sorted = [...parts].sort((a, b) => b.remainder - a.remainder || a.index - b.index);
    for (let i = 0; i < leftover; i += 1) {
      sorted[i].units += 1;
    }
    for (const part of parts) {
      sharesByUser[part.userId] = unitsToAmount(part.units);
    }
  } else {
    for (const part of parts) {
      sharesByUser[part.userId] = unitsToAmount(part.units);
    }
  }

  let error: string | null = null;
  if (!allValid) {
    error = 'Each percentage must be between 0 and 100 (up to 2 decimals).';
  } else if (missingInput) {
    error = 'Enter a percentage for every selected person.';
  } else if (remainingUnits !== 0) {
    error = remainingUnits > 0 ? 'Percentages must add up to 100%.' : 'Percentages exceed 100%.';
  }

  return {
    isValid: allValid && !missingInput && remainingUnits === 0,
    error,
    totalUnits,
    assignedUnits: percentSum,
    remainingUnits,
    leftoverDistributed: unitsToAmount(leftover),
    sharesByUser,
  };
}

export function initialSharesForEdit(expense: Expense): Record<string, string> {
  const mode: SplitMode = expense.splitType ?? 'AMOUNT';
  const result: Record<string, string> = {};
  if (mode === 'EQUAL') return result;
  if (mode === 'SHARES') {
    return Object.fromEntries(expense.splits.map((split) => [split.userId, String(split.shares ?? 1)]));
  }
  if (mode === 'AMOUNT' || expense.amount <= 0 || expense.splits.length === 0) {
    for (const split of expense.splits) {
      result[split.userId] = split.share.toFixed(2);
    }
    return result;
  }
  const totalUnits = Math.round(expense.amount * 100);
  let assignedPct = 0;
  expense.splits.forEach((split, index) => {
    const shareUnits = Math.round(split.share * 100);
    if (index === expense.splits.length - 1) {
      const last = Math.max(0, 10000 - assignedPct);
      result[split.userId] = (last / 100).toFixed(2);
    } else {
      const pct = Math.round((shareUnits * 10000) / totalUnits);
      assignedPct += pct;
      result[split.userId] = (pct / 100).toFixed(2);
    }
  });
  return result;
}

export type SettlementValidation =
  | { ok: true; amount: number; units: number; remaining: number }
  | { ok: false; error: string };

export function validatePartialSettlement(input: string, maxAmount: number, currency = 'INR'): SettlementValidation {
  const maxUnits = Math.round(maxAmount * 100);
  const units = parseUnits(input);
  if (units === null) {
    return { ok: false, error: 'Enter a valid amount greater than 0 (up to 2 decimals).' };
  }
  if (units > maxUnits) {
    return {
      ok: false,
      error: `Amount cannot exceed ${formatMoney(unitsToAmount(maxUnits), currency)}.`,
    };
  }
  return {
    ok: true,
    amount: unitsToAmount(units),
    units,
    remaining: unitsToAmount(maxUnits - units),
  };
}

export function canManageExpense(
  expense: Pick<Expense, 'status' | 'paidBy'>,
  currentUserId: string | null | undefined,
  userRole: string | null | undefined,
): boolean {
  if (expense.status !== 'OPEN') return false;
  if (userRole === 'ADMIN') return true;
  if (!currentUserId) return false;
  return expense.paidBy.toLowerCase() === currentUserId.toLowerCase();
}

export interface ExpenseProgress {
  totalAmount: number;
  paidAmount: number;
  remainingAmount: number;
  paidCount: number;
  totalCount: number;
  percent: number;
  allSettled: boolean;
}

export function getSplitPaidAndRemaining(
  expense: Pick<Expense, 'paidBy'>,
  split: ExpenseSplit,
): { paidUnits: number; remainingUnits: number; shareUnits: number; done: boolean; partial: boolean } {
  const shareUnits = Math.round(split.share * 100);
  const isPayer = split.userId.toLowerCase() === expense.paidBy.toLowerCase();
  const paidUnits =
    isPayer
      ? shareUnits
      : split.paidAmount !== undefined
        ? Math.min(shareUnits, Math.round(split.paidAmount * 100))
        : split.settled
          ? shareUnits
          : 0;
  const remainingUnits = Math.max(0, shareUnits - paidUnits);
  return {
    paidUnits,
    remainingUnits,
    shareUnits,
    done: remainingUnits === 0,
    partial: paidUnits > 0 && remainingUnits > 0,
  };
}

export function getExpenseProgress(expense: Pick<Expense, 'paidBy' | 'amount' | 'splits'>): ExpenseProgress {
  let totalUnits = 0;
  let paidUnits = 0;
  let paidCount = 0;

  for (const split of expense.splits) {
    const info = getSplitPaidAndRemaining(expense, split);
    totalUnits += info.shareUnits;
    paidUnits += info.paidUnits;
    if (info.done) paidCount += 1;
  }

  const effectiveTotal = totalUnits || Math.round(expense.amount * 100);
  const remainingUnits = Math.max(0, effectiveTotal - paidUnits);
  const percent = effectiveTotal > 0 ? Math.min(100, Math.round((paidUnits / effectiveTotal) * 100)) : 100;

  return {
    totalAmount: unitsToAmount(effectiveTotal),
    paidAmount: unitsToAmount(paidUnits),
    remainingAmount: unitsToAmount(remainingUnits),
    paidCount,
    totalCount: expense.splits.length,
    percent,
    allSettled: expense.splits.length > 0 && paidCount === expense.splits.length,
  };
}

export interface ExpenseShare {
  split: ExpenseSplit;
  paidUnits: number;
  remainingUnits: number;
  done: boolean;
  partial: boolean;
}

/**
 * Everyone's share of an expense and what is still open on it. Settling up with the group names no
 * expense, so someone who owes nothing on any of the group's expenses has paid this one too.
 */
export function expenseShares(expense: Expense, expenses: readonly Expense[]): ExpenseShare[] {
  const owing = new Set<string>();
  for (const { splits } of expenses) {
    for (const split of splits) if (split.outstanding) owing.add(split.userId);
  }
  return expense.splits.map((split) => {
    const { paidUnits, remainingUnits, shareUnits, done, partial } = getSplitPaidAndRemaining(expense, split);
    if (split.outstanding !== undefined && !owing.has(split.userId)) {
      return { split, paidUnits: shareUnits, remainingUnits: 0, done: true, partial: false };
    }
    return { split, paidUnits, remainingUnits, done, partial };
  });
}

export function progressOf(shares: readonly ExpenseShare[]) {
  const paidUnits = shares.reduce((sum, share) => sum + share.paidUnits, 0);
  const remainingUnits = shares.reduce((sum, share) => sum + share.remainingUnits, 0);
  return {
    paidUnits,
    remainingUnits,
    paidCount: shares.filter(({ done }) => done).length,
    percent: remainingUnits === 0 ? 100 : Math.floor((paidUnits / (paidUnits + remainingUnits)) * 100),
  };
}

export function splitPaymentDetail(
  expense: Pick<Expense, 'paidBy' | 'currency'>,
  split: ExpenseSplit,
  memberName: (userId: string) => string,
): string {
  const isPayer = split.userId.toLowerCase() === expense.paidBy.toLowerCase();
  if (isPayer) return 'Paid the bill';
  const info = getSplitPaidAndRemaining(expense, split);
  const payments = split.payments ?? [];
  const last = payments[payments.length - 1];
  const noteSuffix = last?.note ? ` · ${last.note}` : '';
  if (info.done) {
    if (last?.onBehalfOfUserId) {
      return `Paid by ${memberName(last.fromUserId)} for ${memberName(last.onBehalfOfUserId)}${noteSuffix}`;
    }
    if (last) {
      return `Paid to ${memberName(last.toUserId)}${noteSuffix}`;
    }
    return 'Paid';
  }
  if (info.partial) {
    const coveredPrefix = last?.onBehalfOfUserId
      ? `by ${memberName(last.fromUserId)} `
      : '';
    return `${formatMoney(unitsToAmount(info.paidUnits), expense.currency)} paid ${coveredPrefix}· ${formatMoney(unitsToAmount(info.remainingUnits), expense.currency)} left`;
  }
  return 'Pending';
}

export function isGroupOwnerOrAdmin(
  members: readonly { userId: string; role?: string | null }[],
  currentUserId: string | null | undefined,
  userRole: string | null | undefined,
): boolean {
  if (userRole === 'ADMIN') return true;
  if (!currentUserId) return false;
  const mine = members.find((m) => m.userId.toLowerCase() === currentUserId.toLowerCase());
  return mine?.role === 'OWNER' || mine?.role === 'ADMIN';
}

export function formatSettlementActivity(
  item: Pick<SettlementRecord, 'fromUserId' | 'toUserId' | 'onBehalfOfUserId' | 'amount' | 'currency' | 'note'>,
  memberName: (userId: string) => string,
): string {
  const amount = formatMoney(item.amount, item.currency || 'INR');
  const note = item.note ? ` · ${item.note}` : '';
  if (item.onBehalfOfUserId) {
    return `${memberName(item.fromUserId)} covered ${amount} of ${memberName(item.onBehalfOfUserId)}’s share to ${memberName(item.toUserId)}${note}`;
  }
  return `${memberName(item.fromUserId)} paid ${memberName(item.toUserId)} ${amount}${note}`;
}

export interface ExpenseActivityItem {
  id: string;
  text: string;
  createdAt: string | null;
  tone: 'success' | 'neutral' | 'danger';
}

export function buildExpenseActivityFeed(
  expenses: readonly Expense[],
  settlements: readonly SettlementRecord[],
  memberName: (userId: string) => string,
  limit = 12,
): ExpenseActivityItem[] {
  const items: ExpenseActivityItem[] = [];

  for (const s of settlements) {
    items.push({
      id: `s-${s.id}`,
      text: formatSettlementActivity(s, memberName),
      createdAt: s.createdAt ?? null,
      tone: 'success',
    });
  }

  for (const e of expenses) {
    const statusSuffix = e.status === 'CANCELLED' ? ' (cancelled)' : '';
    const each = e.splitType === 'EQUAL' && e.splits.length > 0 ? ` (${formatMoney(e.splits[0].share, e.currency)} each)` : '';
    items.push({
      id: `e-${e.id}`,
      text: `${memberName(e.paidBy)} added ${e.title} · ${formatMoney(e.amount, e.currency)}${each}${statusSuffix}`,
      createdAt: e.createdAt ?? null,
      tone: e.status === 'CANCELLED' ? 'danger' : 'neutral',
    });
  }

  return items
    .sort((a, b) => {
      const ta = a.createdAt ? Date.parse(a.createdAt) : 0;
      const tb = b.createdAt ? Date.parse(b.createdAt) : 0;
      return (Number.isFinite(tb) ? tb : 0) - (Number.isFinite(ta) ? ta : 0);
    })
    .slice(0, limit);
}

export type SharePaymentFormValidation =
  | { ok: true; amount: number; units: number; remaining: number }
  | { ok: false; error: string };

export function validateSharePaymentForm(
  mode: 'direct' | 'behalf',
  fromUserId: string,
  toUserId: string,
  onBehalfOfUserId: string,
  amountInput: string,
  maxAmount: number | null,
  currency = 'INR',
): SharePaymentFormValidation {
  if (!fromUserId || !toUserId) {
    return { ok: false, error: 'Choose both who paid and who received the payment.' };
  }
  if (fromUserId.toLowerCase() === toUserId.toLowerCase()) {
    return { ok: false, error: '“Who paid?” and “Paid to?” must be different people.' };
  }
  if (mode === 'behalf') {
    if (!onBehalfOfUserId) {
      return { ok: false, error: 'Choose whose share is being covered.' };
    }
    if (
      onBehalfOfUserId.toLowerCase() === fromUserId.toLowerCase()
      || onBehalfOfUserId.toLowerCase() === toUserId.toLowerCase()
    ) {
      return { ok: false, error: 'Pick a third person whose share is being covered.' };
    }
  }
  const units = parseUnits(amountInput);
  if (units === null) {
    return { ok: false, error: 'Enter a valid amount greater than 0 (up to 2 decimals).' };
  }
  if (maxAmount !== null) {
    return validatePartialSettlement(amountInput, maxAmount, currency);
  }
  return { ok: true, amount: unitsToAmount(units), units, remaining: 0 };
}
