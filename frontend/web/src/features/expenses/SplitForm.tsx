import { useMemo, useState, type FormEvent } from 'react';
import { Alert, Button, Icon, Modal } from '../../components/ui/index.ts';
import { UserAvatar } from '../../shared/photos/index.ts';
import {
  computeDraftSplitPreview,
  editLimits,
  formatMoney,
  initialSharesForEdit,
  parseUnits,
  restOfSplit,
  unitsToAmount,
  type Expense,
  type ExpenseDraft,
  type SplitMode,
} from './expenseLogic.ts';
import type { ExpenseMember } from './GroupExpensesPanel.tsx';

const MODES: readonly { id: SplitMode; name: string; heading: string }[] = [
  { id: 'EQUAL', name: 'Evenly', heading: 'Split evenly' },
  { id: 'AMOUNT', name: 'Amounts', heading: 'Split by amounts' },
  { id: 'SHARES', name: 'Shares', heading: 'Split by shares' },
  { id: 'PERCENT', name: 'Percent', heading: 'Split by percentages' },
];
const MAX_SHARES = 1000;

function ModeMark({ mode }: { mode: SplitMode }) {
  if (mode === 'AMOUNT') return <span aria-hidden="true">123</span>;
  if (mode === 'PERCENT') return <span aria-hidden="true">%</span>;
  return <Icon name={mode === 'EQUAL' ? 'users' : 'pie'} size={20} />;
}

/** Digits with at most two decimals, as typed; anything else is not taken over. */
function moneyInput(text: string): string | null {
  const value = text.replace(',', '.');
  return /^\d{0,9}(\.\d{0,2})?$/.test(value) ? value : null;
}

export interface SplitFormProps {
  members: readonly ExpenseMember[];
  currentUserId: string;
  currency: string;
  /** An expense to change; without it a new one is made, which starts with only its amount. */
  editing?: Expense | null;
  busy: boolean;
  error?: string;
  memberName: (userId: string) => string;
  onSave: (draft: ExpenseDraft) => void;
  onCancel: () => void;
}

/** Splitting an amount: first how much, then for what and between whom, with everyone's part shown as it changes. */
export function SplitForm({
  members,
  currentUserId,
  currency,
  editing = null,
  busy,
  error,
  memberName,
  onSave,
  onCancel,
}: SplitFormProps) {
  const [step, setStep] = useState<'amount' | 'split'>(editing ? 'split' : 'amount');
  const [amount, setAmount] = useState(editing ? String(editing.amount) : '');
  const [title, setTitle] = useState(editing?.title ?? '');
  const [notes, setNotes] = useState<string | null>(editing?.description ?? null);
  const [paidBy, setPaidBy] = useState(editing?.paidBy ?? (currentUserId || members[0]?.userId || ''));
  const [mode, setMode] = useState<SplitMode>(editing ? (editing.splitType ?? 'AMOUNT') : 'EQUAL');
  const [left, setLeft] = useState<ReadonlySet<string>>(() => {
    if (!editing) return new Set();
    const within = new Set(editing.splits.map(({ userId }) => userId.toLowerCase()));
    return new Set(members.filter(({ userId }) => !within.has(userId.toLowerCase())).map(({ userId }) => userId));
  });
  const [shares, setShares] = useState<Record<string, string>>(() => (editing ? initialSharesForEdit(editing) : {}));

  // The user first, then the others; an expense can also hold people who have left the group since.
  const people = useMemo(() => {
    const ids = members.map(({ userId }) => userId);
    for (const userId of editing ? [...editing.splits.map((split) => split.userId), editing.paidBy] : []) {
      if (!ids.some((id) => id.toLowerCase() === userId.toLowerCase())) ids.push(userId);
    }
    return ids.sort((a, b) => Number(b === currentUserId) - Number(a === currentUserId));
  }, [members, editing, currentUserId]);

  const chosen = people.filter((userId) => !left.has(userId));
  const rest = restOfSplit(amount, mode, chosen, shares);
  // Nothing typed is what the others leave, else 0, or one share.
  const values = Object.fromEntries(
    chosen.map((id) => [id, shares[id]?.replace(/\.$/, '') || (mode === 'SHARES' ? '1' : id === rest?.userId ? rest.value : '0')]),
  );
  const preview = computeDraftSplitPreview(amount, mode, chosen, values);
  const amountValid = parseUnits(amount) !== null;

  const remaining = unitsToAmount(Math.abs(preview.remainingUnits));
  const limits = useMemo(() => (editing ? editLimits(editing) : null), [editing]);
  const tooLow = limits !== null && preview.totalUnits !== null && preview.totalUnits < limits.minUnits;
  // Somebody whose share would be less than they have already paid.
  const cut = limits && preview.isValid && !tooLow
    ? [...limits.paid].find(([userId, units]) => Math.round((preview.sharesByUser[userId] ?? 0) * 100) < units)
    : undefined;
  const canSave = preview.isValid && !tooLow && !cut;
  const status = cut
    ? `${memberName(cut[0])} already paid ${formatMoney(unitsToAmount(cut[1]), currency)}`
    : chosen.length === 0
      ? preview.error
      : preview.totalUnits === null || preview.remainingUnits === 0
        ? null
        : `${mode === 'PERCENT' ? `${remaining}%` : formatMoney(remaining, currency)} ${preview.remainingUnits > 0 ? 'left' : 'too much'}`;

  const setShare = (userId: string, value: string) => setShares((previous) => ({ ...previous, [userId]: value }));

  /** Between two people, changing one part changes the other. */
  const setPart = (userId: string, value: string) => {
    const other = chosen.length === 2 ? chosen.find((id) => id !== userId) : undefined;
    setShares((previous) => ({ ...previous, ...(other ? { [other]: '' } : {}), [userId]: value }));
  };

  function submit(event: FormEvent) {
    event.preventDefault();
    if (step === 'amount') {
      if (amountValid) setStep('split');
      return;
    }
    if (busy || !canSave) return;
    onSave({
      title: title.trim() || 'Split expense',
      description: notes?.trim() || null,
      paidBy: paidBy || undefined,
      amount: amount.trim().replace(/\.$/, ''),
      currency,
      splitType: mode,
      // Whoever has no part of it is not in the split.
      participants: chosen.filter((userId) => Number(values[userId]) > 0 || mode === 'EQUAL').map((userId) => ({
        userId,
        ...(mode === 'AMOUNT' ? { amount: values[userId] } : {}),
        ...(mode === 'PERCENT' ? { percent: values[userId] } : {}),
        ...(mode === 'SHARES' ? { shares: Number(values[userId]) } : {}),
      })),
    });
  }

  function control(userId: string) {
    const share = preview.sharesByUser[userId];
    const part = formatMoney(share ?? 0, currency);
    if (left.has(userId)) return null;
    if (mode === 'EQUAL') return <strong className="cu-split-part">{preview.totalUnits === null ? '—' : part}</strong>;
    if (mode === 'SHARES') {
      const count = Number(values[userId]);
      return (
        <span className="cu-split-stepper">
          <button
            type="button"
            aria-label={`One share less for ${memberName(userId)}`}
            disabled={count <= 1}
            onClick={() => setShare(userId, String(count - 1))}
          >
            −
          </button>
          <output aria-label={`Shares of ${memberName(userId)}`}>{count}</output>
          <button
            type="button"
            aria-label={`One share more for ${memberName(userId)}`}
            disabled={count >= MAX_SHARES}
            onClick={() => setShare(userId, String(count + 1))}
          >
            +
          </button>
        </span>
      );
    }
    return (
      <label className="cu-split-value">
        {mode === 'AMOUNT' && <span aria-hidden="true">{currency === 'INR' ? '₹' : currency}</span>}
        <input
          inputMode="decimal"
          className={rest?.userId === userId ? 'cu-split-rest' : undefined}
          placeholder={rest?.userId === userId ? rest.value : '0'}
          aria-label={`${mode === 'AMOUNT' ? 'Amount' : 'Percentage'} for ${memberName(userId)}`}
          value={shares[userId] ?? ''}
          onChange={(event) => {
            const value = moneyInput(event.target.value);
            if (value !== null) setPart(userId, value);
          }}
        />
        {mode === 'PERCENT' && <span aria-hidden="true">%</span>}
      </label>
    );
  }

  return (
    <Modal
      open
      title={editing ? 'Edit expense' : 'Split expense'}
      className="cu-split-modal"
      closeOnBackdrop={false}
      onClose={() => {
        if (!busy) onCancel();
      }}
      footer={
        <>
          {step === 'split' && <span className="cu-split-status" role="status">{status}</span>}
          <Button
            type="submit"
            form="cu-split-form"
            disabled={step === 'amount' ? !amountValid : busy || !canSave}
          >
            {step === 'amount' ? 'Next' : busy ? 'Sending…' : editing ? 'Save changes' : 'Send request'}
          </Button>
        </>
      }
    >
      <form id="cu-split-form" className="cu-split" onSubmit={submit}>
        {error && <Alert tone="danger">{error}</Alert>}
        <label className="cu-split-amount">
          <span>Enter amount to split</span>
          <span className="cu-split-amount-row">
            <span aria-hidden="true">{currency === 'INR' ? '₹' : currency}</span>
            <input
              name="amount"
              inputMode="decimal"
              autoComplete="off"
              autoFocus={!editing}
              placeholder="0"
              style={{ width: `${Math.max(1, amount.length) + 0.4}ch` }}
              value={amount}
              onChange={(event) => {
                const value = moneyInput(event.target.value);
                if (value !== null) setAmount(value);
              }}
            />
          </span>
        </label>
        {limits && (
          <p className={tooLow ? 'cu-split-limit cu-split-limit-low' : 'cu-split-limit'} role={tooLow ? 'alert' : undefined}>
            {formatMoney(unitsToAmount(limits.paidUnits), currency)} already paid, so the amount can’t be less than{' '}
            {formatMoney(unitsToAmount(limits.minUnits), currency)}.
          </p>
        )}

        {step === 'split' && (
          <>
            <input
              className="cu-split-title"
              name="title"
              aria-label="What's this for?"
              placeholder="What's this for?"
              autoComplete="off"
              maxLength={160}
              autoFocus={!editing}
              value={title}
              onChange={(event) => setTitle(event.target.value)}
            />
            <div className="cu-split-extra">
              <label>
                Paid by{' '}
                <select
                  value={paidBy}
                  disabled={Boolean(editing)}
                  title={editing ? 'The payer can’t be changed when editing.' : undefined}
                  onChange={(event) => setPaidBy(event.target.value)}
                >
                  {people.map((userId) => (
                    <option key={userId} value={userId}>
                      {memberName(userId)}
                    </option>
                  ))}
                </select>
              </label>
              {notes === null && (
                <button type="button" className="cu-exp-link-btn" onClick={() => setNotes('')}>
                  Add a note
                </button>
              )}
            </div>
            {notes !== null && (
              <textarea
                className="cu-exp-textarea"
                aria-label="Note"
                placeholder="Bill number, place, or what was ordered"
                maxLength={2000}
                value={notes}
                onChange={(event) => setNotes(event.target.value)}
              />
            )}

            <div className="cu-split-modes" role="group" aria-label="How to split">
              {MODES.map(({ id, name }) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={mode === id}
                  onClick={() => {
                    if (mode === id) return;
                    setMode(id);
                    setShares({});
                  }}
                >
                  <ModeMark mode={id} />
                  <small>{name}</small>
                </button>
              ))}
            </div>

            <fieldset className="cu-split-people">
              <legend>{MODES.find(({ id }) => id === mode)!.heading}</legend>
              {people.map((userId) => {
                const name = memberName(userId);
                const share = preview.sharesByUser[userId];
                return (
                  <div key={userId} className="cu-split-person">
                    <label>
                      <input
                        type="checkbox"
                        checked={!left.has(userId)}
                        onChange={(event) => {
                          const next = new Set(left);
                          if (event.target.checked) next.delete(userId);
                          else next.add(userId);
                          setLeft(next);
                        }}
                      />
                      <UserAvatar id={userId} name={name} size={40} />
                      <span className="cu-split-name">
                        {name}
                        {(mode === 'SHARES' || mode === 'PERCENT') && !left.has(userId) && share !== undefined && (
                          <small>{formatMoney(share, currency)}</small>
                        )}
                      </span>
                    </label>
                    {control(userId)}
                  </div>
                );
              })}
            </fieldset>
          </>
        )}
      </form>
    </Modal>
  );
}
