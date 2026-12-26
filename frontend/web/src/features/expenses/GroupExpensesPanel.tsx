import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import './expenses.css';
import { Alert, Badge, Button, EmptyState, Icon, Input, Modal } from '../../components/ui/index.ts';
import { useAuth } from '../../shared/auth/index.ts';
import { isFlagOn } from '../../shared/flags/index.ts';
import { UserAvatar } from '../../shared/photos/index.ts';
import type { GroupMemberDto } from '../groups/types.ts';
import {
  OVER_PAYMENT_LIMIT,
  onlinePayment,
  PAYMENTS_DISABLED,
  PAYMENTS_UNAVAILABLE,
} from '../payments/onlinePayments.ts';
import {
  createPaymentsClient,
  type PaymentReceipt,
  type PaymentRuleValues,
  type PaymentVerification,
} from '../payments/paymentsClient.ts';
import { loadRazorpayCheckout, openRazorpayCheckout } from '../payments/razorpayCheckout.ts';
import {
  buildExpenseActivityFeed,
  canManageExpense,
  computeDraftSplitPreview,
  formatExpenseDate,
  formatMoney,
  getExpenseProgress,
  getSplitPaidAndRemaining,
  initialSharesForEdit,
  isGroupOwnerOrAdmin,
  SPLIT_LABELS,
  splitPaymentDetail,
  summarizeExpenses,
  unitsToAmount,
  validateSharePaymentForm,
} from './expenseLogic.ts';
import {
  createExpensesClient,
  type Balances,
  type Debt,
  type Expense,
  type ExpenseDraft,
  type SettlementRecord,
  type SplitMode,
} from './expensesClient.ts';

/** Someone an expense can be split with (group member or direct-chat participant). */
export type ExpenseMember = Pick<GroupMemberDto, 'userId' | 'displayName'> & {
  role?: GroupMemberDto['role'];
};

type ExpenseClient = ReturnType<typeof createExpensesClient>;

interface Props {
  groupId: string;
  members: readonly ExpenseMember[];
  /** Scrolls to what the user owes this member (an expense card in the chat). */
  settleWith?: string | null;
}

type PaymentFlow = {
  debt: Debt;
  idempotencyKey: string;
  phase: 'starting' | 'checkout' | 'verifying' | 'order-failed' | 'verification-failed' | 'failure' | 'success';
  message?: string;
  verification?: PaymentVerification;
  receipt?: PaymentReceipt;
};

interface SharePaymentState {
  mode: 'direct' | 'behalf';
  fromUserId: string;
  toUserId: string;
  onBehalfOfUserId: string;
  expenseId: string | null;
  amount: string;
  note: string;
}

const NOTE_PRESETS = ['Paid via GPay', 'Paid in cash', 'Covered share'] as const;

function pickDefaultShareState(
  expenses: readonly Expense[],
  balances: Balances,
  members: readonly ExpenseMember[],
  userId: string | undefined,
  isAdmin: boolean,
): SharePaymentState {
  const me = userId?.toLowerCase() ?? '';
  for (const exp of expenses) {
    if (exp.status !== 'OPEN') continue;
    const isPayer = Boolean(me && exp.paidBy.toLowerCase() === me);
    for (const split of exp.splits) {
      const info = getSplitPaidAndRemaining(exp, split);
      if (info.done) continue;
      const isOwn = Boolean(me && split.userId.toLowerCase() === me);
      const rem = unitsToAmount(info.remainingUnits).toFixed(2);
      if (isOwn) {
        return {
          mode: 'direct',
          fromUserId: split.userId,
          toUserId: exp.paidBy,
          onBehalfOfUserId: '',
          expenseId: exp.id,
          amount: rem,
          note: 'Paid via GPay',
        };
      }
      if (isPayer || isAdmin) {
        if (!isPayer && me && me !== exp.paidBy.toLowerCase()) {
          return {
            mode: 'behalf',
            fromUserId: userId ?? '',
            toUserId: exp.paidBy,
            onBehalfOfUserId: split.userId,
            expenseId: exp.id,
            amount: rem,
            note: 'Covered share',
          };
        }
        return {
          mode: 'direct',
          fromUserId: split.userId,
          toUserId: exp.paidBy,
          onBehalfOfUserId: '',
          expenseId: exp.id,
          amount: rem,
          note: 'Paid via GPay',
        };
      }
    }
  }
  const debt = balances.simplifiedDebts[0];
  if (debt) {
    return {
      mode: 'direct',
      fromUserId: debt.fromUserId,
      toUserId: debt.toUserId,
      onBehalfOfUserId: '',
      expenseId: null,
      amount: debt.amount.toFixed(2),
      note: 'Paid via GPay',
    };
  }
  return {
    mode: 'direct',
    fromUserId: userId ?? members[0]?.userId ?? '',
    toUserId: members.find((m) => m.userId !== userId)?.userId ?? members[0]?.userId ?? '',
    onBehalfOfUserId: '',
    expenseId: null,
    amount: '',
    note: 'Paid via GPay',
  };
}

interface ExpenseFormProps {
  members: readonly ExpenseMember[];
  currentUserId: string;
  currency: string;
  editing?: Expense | null;
  busy: boolean;
  onSave: (draft: ExpenseDraft) => void;
  onCancel: () => void;
  memberName: (userId: string) => string;
}

function ExpenseForm({
  members,
  currentUserId,
  currency,
  editing = null,
  busy,
  onSave,
  onCancel,
  memberName,
}: ExpenseFormProps) {
  const initialMode: SplitMode = editing ? (editing.splitType ?? 'AMOUNT') : 'EQUAL';
  const [title, setTitle] = useState(editing?.title ?? '');
  const [amount, setAmount] = useState(editing ? editing.amount.toFixed(2) : '');
  const [description, setDescription] = useState(editing?.description ?? '');
  const [paidBy, setPaidBy] = useState(editing?.paidBy ?? (currentUserId || members[0]?.userId || ''));
  const [mode, setMode] = useState<SplitMode>(initialMode);
  const [included, setIncluded] = useState<Record<string, boolean>>(() => {
    const map: Record<string, boolean> = {};
    if (editing) {
      const splitSet = new Set(editing.splits.map((s) => s.userId.toLowerCase()));
      for (const member of members) {
        map[member.userId] = splitSet.has(member.userId.toLowerCase());
      }
      for (const split of editing.splits) {
        if (!members.some((m) => m.userId.toLowerCase() === split.userId.toLowerCase())) {
          map[split.userId] = true;
        }
      }
    } else {
      for (const member of members) {
        map[member.userId] = true;
      }
    }
    return map;
  });
  const [shares, setShares] = useState<Record<string, string>>(() =>
    editing ? initialSharesForEdit(editing) : {},
  );

  const allOptions = useMemo(() => {
    const list: ExpenseMember[] = [...members];
    if (editing) {
      for (const split of editing.splits) {
        if (!list.some((m) => m.userId.toLowerCase() === split.userId.toLowerCase())) {
          list.push({ userId: split.userId, displayName: memberName(split.userId) });
        }
      }
      if (!list.some((m) => m.userId.toLowerCase() === editing.paidBy.toLowerCase())) {
        list.push({ userId: editing.paidBy, displayName: memberName(editing.paidBy) });
      }
    }
    return list;
  }, [members, editing, memberName]);

  const selectedIds = allOptions.filter((member) => included[member.userId]).map((member) => member.userId);
  const preview = useMemo(
    () => computeDraftSplitPreview(amount, mode, selectedIds, shares),
    [amount, mode, selectedIds, shares],
  );

  const canSubmit = !busy && title.trim().length > 0 && preview.isValid;

  function selectAll(checked: boolean) {
    const next: Record<string, boolean> = {};
    for (const member of allOptions) next[member.userId] = checked;
    setIncluded(next);
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canSubmit) return;
    onSave({
      title: title.trim(),
      description: description.trim() || null,
      paidBy: paidBy || undefined,
      amount: amount.trim(),
      currency,
      splitType: mode,
      participants: selectedIds.map((userId) => ({
        userId,
        ...(mode === 'AMOUNT' ? { amount: shares[userId]?.trim() } : {}),
        ...(mode === 'PERCENT' ? { percent: shares[userId]?.trim() } : {}),
      })),
    });
  }

  const remainingTone =
    preview.remainingUnits === 0 && preview.isValid
      ? 'success'
      : preview.remainingUnits < 0
        ? 'danger'
        : 'warning';

  const remainingLabel =
    mode === 'AMOUNT' && preview.totalUnits !== null
      ? preview.remainingUnits === 0 && preview.isValid
        ? 'Balanced'
        : preview.remainingUnits > 0
          ? `${formatMoney(unitsToAmount(preview.remainingUnits), currency)} left to assign`
          : `${formatMoney(unitsToAmount(Math.abs(preview.remainingUnits)), currency)} over total`
      : mode === 'PERCENT'
        ? preview.remainingUnits === 0 && preview.isValid
          ? '100% allocated'
          : preview.remainingUnits > 0
            ? `${unitsToAmount(preview.remainingUnits).toFixed(2)}% remaining`
            : `${unitsToAmount(Math.abs(preview.remainingUnits)).toFixed(2)}% over 100%`
        : null;

  return (
    <form className="cu-exp-form" onSubmit={submit}>
      <Input
        label="Title"
        name="title"
        placeholder="e.g. Dinner at Spice Hub, cab ride, groceries"
        required
        maxLength={160}
        value={title}
        onChange={(event) => setTitle(event.target.value)}
      />

      <div className="cu-exp-form-row">
        <Input
          label={`Amount (${currency})`}
          name="amount"
          type="number"
          placeholder="0.00"
          required
          min="0.01"
          step="0.01"
          value={amount}
          onChange={(event) => setAmount(event.target.value)}
        />

        <div className="cu-exp-field">
          <label className="cu-exp-label" htmlFor="cu-exp-paid-by">Who paid?</label>
          <select
            id="cu-exp-paid-by"
            className="cu-exp-select"
            value={paidBy}
            disabled={Boolean(editing)}
            onChange={(event) => setPaidBy(event.target.value)}
          >
            {allOptions.map((member) => (
              <option key={member.userId} value={member.userId}>
                {memberName(member.userId)}
              </option>
            ))}
          </select>
          {editing && <span className="cu-exp-hint">The payer can’t be changed when editing.</span>}
        </div>
      </div>

      <div className="cu-exp-field">
        <label className="cu-exp-label" htmlFor="cu-exp-notes">Notes (optional)</label>
        <textarea
          id="cu-exp-notes"
          className="cu-exp-textarea"
          placeholder="Add details like bill number, place, or what was ordered"
          maxLength={2000}
          value={description}
          onChange={(event) => setDescription(event.target.value)}
        />
      </div>

      <div className="cu-exp-field">
        <span className="cu-exp-label">Split method</span>
        <div className="cu-exp-segmented" role="group" aria-label="Split method">
          {(['EQUAL', 'AMOUNT', 'PERCENT'] as const).map((option) => (
            <button
              key={option}
              type="button"
              className="cu-exp-segment"
              aria-pressed={mode === option}
              onClick={() => {
                setMode(option);
                setShares({});
              }}
            >
              {SPLIT_LABELS[option]}
            </button>
          ))}
        </div>
      </div>

      <fieldset className="cu-exp-fieldset">
        <div className="cu-exp-fieldset-head">
          <legend className="cu-exp-label">Split with ({selectedIds.length})</legend>
          <div className="cu-exp-quick-links">
            <button type="button" className="cu-exp-link-btn" onClick={() => selectAll(true)}>Select all</button>
            <button type="button" className="cu-exp-link-btn" onClick={() => selectAll(false)}>Clear</button>
          </div>
        </div>
        {allOptions.map((member) => {
          const { userId } = member;
          const label = memberName(userId);
          const isChecked = Boolean(included[userId]);
          return (
            <div key={userId} className="cu-exp-participant">
              <label className="cu-exp-participant-check">
                <input
                  type="checkbox"
                  checked={isChecked}
                  onChange={(event) => {
                    const checked = event.target.checked;
                    setIncluded((previous) => ({ ...previous, [userId]: checked }));
                  }}
                />
                <UserAvatar id={userId} name={label} size={26} />
                <span>{label}</span>
              </label>
              {mode !== 'EQUAL' && isChecked && (
                <div className="cu-exp-share-input">
                  <Input
                    label={label + (mode === 'AMOUNT' ? ` share (${currency})` : ' share (%)')}
                    aria-label={label + (mode === 'AMOUNT' ? ` share (${currency})` : ' share (%)')}
                    type="number"
                    min="0"
                    max={mode === 'PERCENT' ? '100' : undefined}
                    step="0.01"
                    placeholder={mode === 'AMOUNT' ? '0.00' : '0'}
                    required
                    value={shares[userId] ?? ''}
                    onChange={(event) => {
                      const value = event.target.value;
                      setShares((previous) => ({ ...previous, [userId]: value }));
                    }}
                  />
                </div>
              )}
            </div>
          );
        })}
      </fieldset>

      <div className="cu-exp-preview" aria-live="polite">
        <div className="cu-exp-preview-head">
          <span className="cu-exp-label">Live split preview</span>
          {remainingLabel ? (
            <Badge tone={remainingTone}>{remainingLabel}</Badge>
          ) : preview.isValid ? (
            <Badge tone="success">Balanced</Badge>
          ) : null}
        </div>
        {preview.error && <p className="cu-exp-preview-error">{preview.error}</p>}
        {selectedIds.length > 0 && preview.totalUnits !== null && (
          <ul className="cu-exp-preview-list">
            {selectedIds.map((userId) => {
              const share = preview.sharesByUser[userId];
              return (
                <li key={userId} className="cu-exp-preview-row">
                  <span>{memberName(userId)}</span>
                  <strong>{share !== undefined ? formatMoney(share, currency) : '—'}</strong>
                </li>
              );
            })}
          </ul>
        )}
        {preview.leftoverDistributed > 0 && preview.isValid && (
          <span className="cu-exp-hint">
            Includes {formatMoney(preview.leftoverDistributed, currency)} rounding adjustment so the split matches the total.
          </span>
        )}
      </div>

      <div className="cu-exp-modal-actions">
        <Button type="button" variant="secondary" disabled={busy} onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" disabled={!canSubmit}>
          {busy ? 'Saving…' : editing ? 'Save changes' : 'Save expense'}
        </Button>
      </div>
    </form>
  );
}

/** The Add expense form; a failed save can be tried again without saving the expense twice. */
export function AddExpenseModal({
  client,
  members,
  currency = 'INR',
  onClose,
  onSaved,
}: {
  client: ExpenseClient;
  members: readonly ExpenseMember[];
  currency?: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { user } = useAuth();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const keys = useRef(new Map<string, string>());

  function memberName(userId: string) {
    if (userId === user?.id || (user?.id && userId.toLowerCase() === user.id.toLowerCase())) return 'You';
    return members.find((member) => member.userId.toLowerCase() === userId.toLowerCase())?.displayName || 'Unknown member';
  }

  async function save(draft: ExpenseDraft) {
    const form = JSON.stringify(draft);
    const key = keys.current.get(form) ?? crypto.randomUUID();
    keys.current.set(form, key);
    setBusy(true);
    setError('');
    try {
      await client.create(draft, key);
      onSaved();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save.');
      setBusy(false);
    }
  }

  return (
    <Modal open title="Add expense" onClose={() => { if (!busy) onClose(); }}>
      {error && <Alert tone="danger">{error}</Alert>}
      <ExpenseForm
        members={members}
        currentUserId={user?.id ?? ''}
        currency={currency}
        busy={busy}
        memberName={memberName}
        onCancel={onClose}
        onSave={(draft) => void save(draft)}
      />
    </Modal>
  );
}

interface SharePaymentFormProps {
  state: SharePaymentState;
  onChange: (next: SharePaymentState) => void;
  onSubmit: (amount: number, units: number) => void;
  onCancel?: () => void;
  expenses: readonly Expense[];
  balances: Balances;
  members: readonly ExpenseMember[];
  currentUserId: string;
  isAdmin: boolean;
  currency: string;
  busy: boolean;
  error: string;
  memberName: (userId: string) => string;
  idPrefix: string;
}

function SharePaymentForm({
  state,
  onChange,
  onSubmit,
  onCancel,
  expenses,
  balances,
  members,
  currentUserId,
  isAdmin,
  currency,
  busy,
  error,
  memberName,
  idPrefix,
}: SharePaymentFormProps) {
  const expense = state.expenseId ? expenses.find((item) => item.id === state.expenseId) ?? null : null;
  const activeCurrency = expense?.currency || currency;
  const me = currentUserId.toLowerCase();
  const isExpensePayer = Boolean(expense && me && expense.paidBy.toLowerCase() === me);
  const targetOwner = state.mode === 'behalf' ? state.onBehalfOfUserId : state.fromUserId;

  let maxAmount: number | null = null;
  if (expense) {
    const split = expense.splits.find((s) => s.userId.toLowerCase() === targetOwner.toLowerCase());
    maxAmount = split ? unitsToAmount(getSplitPaidAndRemaining(expense, split).remainingUnits) : 0;
  } else {
    const debt = balances.simplifiedDebts.find(
      (item) =>
        item.fromUserId.toLowerCase() === targetOwner.toLowerCase()
        && item.toUserId.toLowerCase() === state.toUserId.toLowerCase(),
    );
    maxAmount = debt ? debt.amount : null;
  }

  const validation = validateSharePaymentForm(
    state.mode,
    state.fromUserId,
    state.toUserId,
    state.onBehalfOfUserId,
    state.amount,
    maxAmount,
    activeCurrency,
  );
  const validationError = 'error' in validation ? validation.error : undefined;

  const payerOptions =
    expense && !(isAdmin || isExpensePayer)
      ? members.filter((m) => me && m.userId.toLowerCase() === me)
      : members;

  const coveredOptions = expense
    ? expense.splits
      .filter((s) => s.userId.toLowerCase() !== expense.paidBy.toLowerCase())
      .map((s) => ({ userId: s.userId, displayName: memberName(s.userId) }))
    : members;

  const canSwitchMode =
    members.length >= 3
    && (isAdmin
      || isExpensePayer
      || Boolean(me && state.fromUserId.toLowerCase() === me)
      || Boolean(me && state.toUserId.toLowerCase() === me));

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!busy && validation.ok) {
      onSubmit(validation.amount, validation.units);
    }
  };

  return (
    <form className="cu-exp-form" onSubmit={handleSubmit}>
      {error && <Alert tone="danger">{error}</Alert>}

      {canSwitchMode && (
        <div className="cu-exp-segmented cu-exp-segmented-2" role="group" aria-label="Payment type">
          <button
            type="button"
            className="cu-exp-segment"
            aria-pressed={state.mode === 'direct'}
            onClick={() =>
              onChange({
                ...state,
                mode: 'direct',
                fromUserId: state.onBehalfOfUserId || state.fromUserId,
                onBehalfOfUserId: '',
                note: state.note === 'Covered share' ? 'Paid via GPay' : state.note,
              })
            }
          >
            Direct (A → B)
          </button>
          <button
            type="button"
            className="cu-exp-segment"
            aria-pressed={state.mode === 'behalf'}
            onClick={() => {
              const target = state.onBehalfOfUserId || state.fromUserId;
              const fallbackPayer =
                members.find(
                  (m) =>
                    m.userId.toLowerCase() !== state.toUserId.toLowerCase()
                    && m.userId.toLowerCase() !== target.toLowerCase(),
                )?.userId ?? currentUserId;
              onChange({
                ...state,
                mode: 'behalf',
                onBehalfOfUserId: target,
                fromUserId:
                  me && me !== state.toUserId.toLowerCase() && me !== target.toLowerCase()
                    ? currentUserId
                    : fallbackPayer,
                note: 'Covered share',
              });
            }}
          >
            Pay for someone
          </button>
        </div>
      )}

      <div className="cu-exp-form-row">
        <div className="cu-exp-field">
          <label className="cu-exp-label" htmlFor={`${idPrefix}-from`}>
            {state.mode === 'behalf' ? 'Who is covering?' : 'Who paid?'}
          </label>
          <select
            id={`${idPrefix}-from`}
            className="cu-exp-select"
            value={state.fromUserId}
            onChange={(event) => onChange({ ...state, fromUserId: event.target.value })}
          >
            {payerOptions.map((member) => (
              <option key={member.userId} value={member.userId}>
                {memberName(member.userId)}
              </option>
            ))}
          </select>
        </div>

        <div className="cu-exp-field">
          <label className="cu-exp-label" htmlFor={`${idPrefix}-to`}>Paid to?</label>
          <select
            id={`${idPrefix}-to`}
            className="cu-exp-select"
            value={state.toUserId}
            disabled={Boolean(expense)}
            onChange={(event) => onChange({ ...state, toUserId: event.target.value })}
          >
            {members.map((member) => (
              <option key={member.userId} value={member.userId}>
                {memberName(member.userId)}
              </option>
            ))}
          </select>
        </div>
      </div>

      {state.mode === 'behalf' && (
        <div className="cu-exp-field">
          <label className="cu-exp-label" htmlFor={`${idPrefix}-behalf`}>
            Whose share are you covering?
          </label>
          <select
            id={`${idPrefix}-behalf`}
            className="cu-exp-select"
            value={state.onBehalfOfUserId}
            onChange={(event) => onChange({ ...state, onBehalfOfUserId: event.target.value })}
          >
            {coveredOptions.map((member) => (
              <option key={member.userId} value={member.userId}>
                {memberName(member.userId)}
              </option>
            ))}
          </select>
          <span className="cu-exp-hint">
            Clears their share with {memberName(state.toUserId)}, and shifts that balance to {memberName(state.fromUserId)}.
          </span>
        </div>
      )}

      <div className="cu-exp-field">
        <Input
          label={`Amount (${activeCurrency})`}
          type="number"
          min="0.01"
          max={maxAmount !== null && maxAmount > 0 ? maxAmount.toFixed(2) : undefined}
          step="0.01"
          placeholder="0.00"
          required
          value={state.amount}
          error={state.amount ? validationError : undefined}
          onChange={(event) => onChange({ ...state, amount: event.target.value })}
        />
        {maxAmount !== null && maxAmount > 0 && (
          <div className="cu-exp-chips">
            {maxAmount >= 0.02 && (
              <button
                type="button"
                className="cu-exp-chip"
                onClick={() =>
                  onChange({
                    ...state,
                    amount: unitsToAmount(Math.floor(Math.round(maxAmount * 100) / 2)).toFixed(2),
                  })
                }
              >
                Half
              </button>
            )}
            <button
              type="button"
              className="cu-exp-chip"
              onClick={() => onChange({ ...state, amount: maxAmount.toFixed(2) })}
            >
              Full share ({formatMoney(maxAmount, activeCurrency)})
            </button>
          </div>
        )}
      </div>

      <div className="cu-exp-field">
        <span className="cu-exp-label">Note (optional)</span>
        <div className="cu-exp-chips">
          {NOTE_PRESETS.map((preset) => (
            <button
              key={preset}
              type="button"
              className={['cu-exp-chip', state.note === preset ? 'cu-exp-chip-active' : ''].filter(Boolean).join(' ')}
              onClick={() => onChange({ ...state, note: preset })}
            >
              {preset}
            </button>
          ))}
        </div>
        <Input
          aria-label="Custom payment note"
          placeholder="Optional note (e.g. cash after lunch)"
          maxLength={300}
          value={state.note}
          onChange={(event) => onChange({ ...state, note: event.target.value })}
        />
      </div>

      <div className="cu-exp-impact" aria-live="polite">
        <span className="cu-exp-impact-title">What changes after saving</span>
        {validation.ok ? (
          state.mode === 'behalf' ? (
            <>
              <span>
                • <strong>{memberName(state.onBehalfOfUserId)}</strong>’s share to{' '}
                <strong>{memberName(state.toUserId)}</strong> is marked paid (
                {formatMoney(validation.amount, activeCurrency)}).
              </span>
              <span>
                • <strong>{memberName(state.onBehalfOfUserId)}</strong> now owes{' '}
                <strong>{memberName(state.fromUserId)}</strong> {formatMoney(validation.amount, activeCurrency)} instead.
              </span>
            </>
          ) : (
            <span>
              • Records <strong>{memberName(state.fromUserId)} → {memberName(state.toUserId)}</strong> for{' '}
              {formatMoney(validation.amount, activeCurrency)}.
              {maxAmount !== null
                ? validation.remaining === 0
                  ? ' This share is fully settled.'
                  : ` ${formatMoney(validation.remaining, activeCurrency)} will remain.`
                : ''}
            </span>
          )
        ) : (
          <span className="cu-exp-muted">{validationError}</span>
        )}
      </div>

      {onCancel ? (
        <div className="cu-exp-modal-actions">
          <Button type="button" variant="secondary" disabled={busy} onClick={onCancel}>
            Cancel
          </Button>
          <Button type="submit" disabled={busy || !validation.ok}>
            {busy ? 'Recording…' : 'Confirm payment'}
          </Button>
        </div>
      ) : (
        <Button type="submit" className="cu-exp-submit-full" disabled={busy || !validation.ok}>
          {busy ? 'Recording…' : 'Confirm payment'}
        </Button>
      )}
    </form>
  );
}

/** Expenses, balances and settling up. */
export function GroupExpensesPanel(props: Props) {
  return <Expenses {...props} />;
}

/** Only what has to be paid, in a window over the chat (the chat's paperclip menu and expense cards). */
export function SettleUpModal(props: Props & { onClose: () => void; onAddExpense: () => void }) {
  return <Expenses {...props} />;
}

function Expenses({
  groupId,
  members,
  settleWith = null,
  onClose,
  onAddExpense,
}: Props & { onClose?: () => void; onAddExpense?: () => void }) {
  const { authorizedFetch, apiBaseUrl, user } = useAuth();
  const onlinePaymentsEnabled = isFlagOn('FEATURE_ONLINE_PAYMENTS');
  const client = useMemo(() => createExpensesClient(authorizedFetch, groupId), [authorizedFetch, groupId]);
  const payments = useMemo(
    () => createPaymentsClient(authorizedFetch, apiBaseUrl),
    [authorizedFetch, apiBaseUrl],
  );
  const [expenses, setExpenses] = useState<{ items: Expense[] } | null>(null);
  const [balances, setBalances] = useState<Balances | null>(null);
  const [settlements, setSettlements] = useState<SettlementRecord[]>([]);
  const [loadError, setLoadError] = useState('');
  const [actionError, setActionError] = useState('');
  const [paymentRule, setPaymentRule] = useState<PaymentRuleValues | null>(null);
  const [paymentRuleError, setPaymentRuleError] = useState('');
  const [paymentFlow, setPaymentFlow] = useState<PaymentFlow | null>(null);
  const [requestingDebt, setRequestingDebt] = useState<string | null>(null);
  const [requestMessage, setRequestMessage] = useState('');
  const [reload, setReload] = useState(0);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<Expense | null>(null);
  const [cancelling, setCancelling] = useState<Expense | null>(null);
  const [collapsedIds, setCollapsedIds] = useState<Record<string, boolean>>({});
  const [sideState, setSideState] = useState<SharePaymentState | null>(null);
  const [sidePulse, setSidePulse] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const settlementKeys = useRef(new Map<string, string>());
  const settleRowRef = useRef<HTMLLIElement | null>(null);

  const isAdmin = isGroupOwnerOrAdmin(members, user?.id, user?.role);

  useEffect(() => {
    if (settleWith && expenses && balances) settleRowRef.current?.scrollIntoView({ block: 'center' });
  }, [settleWith, expenses, balances]);

  useEffect(() => {
    let current = true;
    Promise.all([client.list(), client.balances(), client.settlements()])
      .then(([loadedExpenses, loadedBalances, loadedSettlements]) => {
        if (!current) return;
        setExpenses(loadedExpenses);
        setBalances(loadedBalances);
        setSettlements(loadedSettlements.items);
        setSideState(
          pickDefaultShareState(loadedExpenses.items, loadedBalances, members, user?.id, isAdmin),
        );
      })
      .catch((error: Error) => {
        if (current) setLoadError(error.message);
      });
    return () => {
      current = false;
    };
  }, [client, reload, members, user?.id, isAdmin]);

  useEffect(() => {
    if (!onlinePaymentsEnabled) return;
    let current = true;
    payments
      .getEffectiveRule()
      .then((rule) => {
        if (!current) return;
        setPaymentRule(rule);
        setPaymentRuleError('');
      })
      .catch((error: Error) => {
        if (current) setPaymentRuleError(error.message);
      });
    return () => {
      current = false;
    };
  }, [payments, reload, onlinePaymentsEnabled]);

  function refresh() {
    setExpenses(null);
    setBalances(null);
    setLoadError('');
    setReload((value) => value + 1);
  }

  async function save(action: () => Promise<unknown>, close: () => void) {
    setBusy(true);
    setActionError('');
    try {
      await action();
      close();
      refresh();
    } catch (error) {
      setActionError(error instanceof Error ? error.message : 'Unable to save.');
    } finally {
      setBusy(false);
    }
  }

  function name(userId: string) {
    if (userId === user?.id || (user?.id && userId.toLowerCase() === user.id.toLowerCase())) return 'You';
    return members.find((member) => member.userId.toLowerCase() === userId.toLowerCase())?.displayName || 'Former member';
  }

  function focusShareSheet(next: SharePaymentState) {
    setActionError('');
    setSideState(next);
    const width = rootRef.current?.getBoundingClientRect().width ?? 0;
    if (!onClose && width >= 780) {
      setSidePulse(true);
      window.setTimeout(() => setSidePulse(false), 900);
    } else {
      setModalOpen(true);
    }
  }

  function submitSharePayment(state: SharePaymentState, amount: number, units: number) {
    const transferKey = [
      state.fromUserId,
      state.toUserId,
      state.mode === 'behalf' ? state.onBehalfOfUserId : '-',
      state.expenseId ?? '-',
      units,
    ].join(':');
    const key = settlementKeys.current.get(transferKey) ?? crypto.randomUUID();
    settlementKeys.current.set(transferKey, key);
    void save(
      () =>
        client.settle(
          {
            fromUserId: state.fromUserId,
            toUserId: state.toUserId,
            onBehalfOfUserId: state.mode === 'behalf' ? state.onBehalfOfUserId : null,
            expenseId: state.expenseId,
            amount,
            note: state.note.trim() || null,
          },
          key,
        ),
      () => {
        settlementKeys.current.delete(transferKey);
        setModalOpen(false);
        onClose?.();
      },
    );
  }

  async function beginCheckout(debt: Debt, idempotencyKey = crypto.randomUUID()) {
    setPaymentFlow({ debt, idempotencyKey, phase: 'starting' });
    try {
      const order = await payments.createOrder({ groupId, payeeId: debt.toUserId }, idempotencyKey);
      if (order.status !== 'CREATED') {
        throw new Error('This order is not open for checkout. Retry verification if you already completed payment.');
      }
      const Razorpay = await loadRazorpayCheckout();
      setPaymentFlow({ debt, idempotencyKey, phase: 'checkout' });
      openRazorpayCheckout(
        Razorpay,
        order,
        (response) => {
          const verification: PaymentVerification = { paymentId: order.paymentId, ...response };
          void verifyPayment(debt, idempotencyKey, verification);
        },
        (message) =>
          setPaymentFlow((current) => (current ? { ...current, phase: 'failure', message } : current)),
        () =>
          setPaymentFlow((current) =>
            current?.phase === 'checkout'
              ? { ...current, phase: 'failure', message: 'Checkout was closed before payment completed.' }
              : current,
          ),
      );
    } catch (error) {
      setPaymentFlow({
        debt,
        idempotencyKey,
        phase: 'order-failed',
        message: error instanceof Error ? error.message : 'Unable to start checkout.',
      });
    }
  }

  async function verifyPayment(debt: Debt, idempotencyKey: string, verification: PaymentVerification) {
    setPaymentFlow({ debt, idempotencyKey, phase: 'verifying', verification });
    try {
      const receipt = await payments.verifyPayment(verification);
      setPaymentFlow({ debt, idempotencyKey, phase: 'success', verification, receipt });
      refresh();
    } catch (error) {
      setPaymentFlow({
        debt,
        idempotencyKey,
        phase: 'verification-failed',
        verification,
        message: error instanceof Error ? error.message : 'Payment verification is pending.',
      });
    }
  }

  async function requestPayment(debt: Debt) {
    const debtKey = debt.fromUserId + ':' + debt.toUserId;
    setRequestingDebt(debtKey);
    setActionError('');
    setRequestMessage('');
    try {
      await payments.requestPayment(groupId, debt.fromUserId);
      setRequestMessage(`Payment request sent to ${name(debt.fromUserId)}.`);
    } catch (error) {
      setActionError(error instanceof Error ? error.message : 'Unable to request payment.');
    } finally {
      setRequestingDebt(null);
    }
  }

  if (loadError) {
    const body = (
      <div className="cu-expenses">
        <Alert tone="danger" title="Could not load expenses">{loadError}</Alert>
        <div>
          <Button onClick={refresh}>Retry</Button>
        </div>
      </div>
    );
    return onClose ? <Modal open title="Payment" onClose={onClose}>{body}</Modal> : body;
  }
  if (!expenses || !balances) {
    const loading = <p className="cu-exp-loading" role="status">Loading expenses and balances…</p>;
    return onClose ? <Modal open title="Payment" onClose={onClose}>{loading}</Modal> : loading;
  }

  const currency = balances.currency || 'INR';
  const summary = summarizeExpenses(expenses.items, user?.id, balances.balances);
  const activity = buildExpenseActivityFeed(expenses.items, settlements, name, 12);
  const balanceByUser = new Map(balances.balances.map((b) => [b.userId.toLowerCase(), b.netAmount]));
  const hasSplitSheet = Boolean(sideState && (expenses.items.length > 0 || balances.simplifiedDebts.length > 0));
  const selectedExpense = sideState?.expenseId
    ? expenses.items.find((item) => item.id === sideState.expenseId) ?? null
    : null;

  const notices = (
    <>
      {onlinePaymentsEnabled && paymentRuleError && (
        <Alert tone="warning" title={PAYMENTS_UNAVAILABLE}>{paymentRuleError}</Alert>
      )}
      {onlinePaymentsEnabled && paymentRule && !paymentRule.paymentsEnabled && (
        <Alert tone="info">{PAYMENTS_DISABLED}</Alert>
      )}
      {requestMessage && <Alert tone="success" onDismiss={() => setRequestMessage('')}>{requestMessage}</Alert>}
    </>
  );

  const debtsList = (
    <ul className="cu-exp-debts-list">
      {balances.simplifiedDebts.map((debt) => {
        const isDebtor = Boolean(user?.id && debt.fromUserId.toLowerCase() === user.id.toLowerCase());
        const isCreditor = Boolean(user?.id && debt.toUserId.toLowerCase() === user.id.toLowerCase());
        const canRecordOther = !isDebtor && (isCreditor || isAdmin);
        const online = onlinePaymentsEnabled
          ? onlinePayment(paymentRuleError ? 'unavailable' : paymentRule, debt.amount, currency)
          : { allowed: false, reason: null };
        const showRazorpay = onlinePaymentsEnabled && paymentRule?.paymentsEnabled && currency === 'INR';
        return (
          <li
            key={debt.fromUserId + ':' + debt.toUserId}
            className="cu-exp-debt-row"
            ref={isDebtor && debt.toUserId === settleWith ? settleRowRef : undefined}
          >
            <div className="cu-exp-debt-info">
              <span>
                <strong>{name(debt.fromUserId)}</strong> pays <strong>{name(debt.toUserId)}</strong>
              </span>
              <span className="cu-exp-debt-amount">{formatMoney(debt.amount, currency)}</span>
            </div>
            <div className="cu-exp-debt-actions">
              {isDebtor && (
                <>
                  <Button
                    size="sm"
                    onClick={() =>
                      focusShareSheet({
                        mode: 'direct',
                        fromUserId: debt.fromUserId,
                        toUserId: debt.toUserId,
                        onBehalfOfUserId: '',
                        expenseId: null,
                        amount: debt.amount.toFixed(2),
                        note: 'Paid via GPay',
                      })
                    }
                  >
                    Record payment
                  </Button>
                  {showRazorpay && (
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={!online.allowed}
                      onClick={() => void beginCheckout(debt)}
                    >
                      {!online.allowed ? online.reason ?? OVER_PAYMENT_LIMIT : 'Pay with Razorpay'}
                    </Button>
                  )}
                </>
              )}
              {canRecordOther && (
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() =>
                    focusShareSheet({
                      mode: 'direct',
                      fromUserId: debt.fromUserId,
                      toUserId: debt.toUserId,
                      onBehalfOfUserId: '',
                      expenseId: null,
                      amount: debt.amount.toFixed(2),
                      note: 'Paid via GPay',
                    })
                  }
                >
                  {isCreditor ? 'Mark received' : 'Mark paid'}
                </Button>
              )}
              {!isDebtor && !isCreditor && isAdmin && members.length >= 3 && (
                <Button
                  size="sm"
                  onClick={() =>
                    focusShareSheet({
                      mode: 'behalf',
                      fromUserId: user?.id ?? '',
                      toUserId: debt.toUserId,
                      onBehalfOfUserId: debt.fromUserId,
                      expenseId: null,
                      amount: debt.amount.toFixed(2),
                      note: 'Covered share',
                    })
                  }
                >
                  Pay for {name(debt.fromUserId)}
                </Button>
              )}
              {onlinePaymentsEnabled && isCreditor && paymentRule?.paymentsEnabled && (
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={requestingDebt === debt.fromUserId + ':' + debt.toUserId}
                  loading={requestingDebt === debt.fromUserId + ':' + debt.toUserId}
                  onClick={() => void requestPayment(debt)}
                >
                  Request payment
                </Button>
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );

  const shareModal = (
    <Modal
      open={modalOpen && Boolean(sideState)}
      title={sideState?.mode === 'behalf' ? 'Pay on Behalf of Someone' : 'Record a Share Payment'}
      subtitle={selectedExpense ? `For ${selectedExpense.title}` : undefined}
      onClose={() => { if (!busy) setModalOpen(false); }}
    >
      {sideState && (
        <SharePaymentForm
          idPrefix="modal-settle"
          state={sideState}
          onChange={setSideState}
          onCancel={() => setModalOpen(false)}
          onSubmit={(amount, units) => submitSharePayment(sideState, amount, units)}
          expenses={expenses.items}
          balances={balances}
          members={members}
          currentUserId={user?.id ?? ''}
          isAdmin={isAdmin}
          currency={currency}
          busy={busy}
          error={modalOpen ? actionError : ''}
          memberName={name}
        />
      )}
    </Modal>
  );

  const razorpayModal = onlinePaymentsEnabled ? (
    <Modal
      open={Boolean(paymentFlow)}
      title="Pay with Razorpay"
      subtitle={paymentFlow ? `${formatMoney(paymentFlow.debt.amount, currency)} to ${name(paymentFlow.debt.toUserId)}` : undefined}
      onClose={() => {
        if (paymentFlow && !['starting', 'checkout', 'verifying'].includes(paymentFlow.phase)) {
          setPaymentFlow(null);
        }
      }}
      closeOnBackdrop={false}
      closeOnEscape={false}
    >
      {paymentFlow?.phase === 'starting' && <p role="status">Preparing secure checkout…</p>}
      {paymentFlow?.phase === 'checkout' && <p role="status">Complete your payment in the Razorpay checkout window.</p>}
      {paymentFlow?.phase === 'verifying' && <p role="status">Payment received by checkout. Verifying and recording it…</p>}
      {paymentFlow?.phase === 'order-failed' && (
        <div className="cu-groups-stack">
          <Alert tone="danger" title="Could not start checkout">{paymentFlow.message}</Alert>
          <p>Retrying uses the same request key to avoid creating a duplicate order.</p>
          <Button onClick={() => void beginCheckout(paymentFlow.debt, paymentFlow.idempotencyKey as ReturnType<typeof crypto.randomUUID>)}>
            Retry checkout
          </Button>
        </div>
      )}
      {paymentFlow?.phase === 'verification-failed' && (
        <div className="cu-groups-stack">
          <Alert tone="warning" title="Payment verification pending">{paymentFlow.message}</Alert>
          <p>Do not pay again. Retry verification for this checkout.</p>
          {paymentFlow.verification && (
            <Button
              onClick={() =>
                void verifyPayment(paymentFlow.debt, paymentFlow.idempotencyKey, paymentFlow.verification!)
              }
            >
              Retry verification
            </Button>
          )}
        </div>
      )}
      {paymentFlow?.phase === 'failure' && (
        <div className="cu-groups-stack">
          <Alert tone="danger" title="Payment not completed">{paymentFlow.message}</Alert>
          <p>You can close this message and try checkout again.</p>
        </div>
      )}
      {paymentFlow?.phase === 'success' && (
        <Alert tone="success" title="Payment successful">
          Receipt {paymentFlow.receipt?.receiptNumber} · {paymentFlow.receipt?.status}
        </Alert>
      )}
      {paymentFlow && ['failure', 'success'].includes(paymentFlow.phase) && (
        <div className="cu-groups-actions">
          {paymentFlow.phase === 'failure' && (
            <Button variant="secondary" onClick={() => void beginCheckout(paymentFlow.debt)}>
              Try again
            </Button>
          )}
          <Button
            onClick={() => {
              const paid = paymentFlow.phase === 'success';
              setPaymentFlow(null);
              if (paid) onClose?.();
            }}
          >
            Done
          </Button>
        </div>
      )}
    </Modal>
  ) : null;

  // Compact SettleUpModal used from chat paperclip menu and expense cards (group and 1:1 chats).
  if (onClose) {
    return (
      <>
        <Modal
          open={!modalOpen && !paymentFlow}
          title="Payment"
          subtitle="Settle what is owed in this chat."
          onClose={onClose}
        >
          <div className="cu-expenses">
            {notices}
            {balances.simplifiedDebts.length === 0 ? (
              <>
                <p className="cu-exp-muted">Nobody owes anything here. Add an expense first, then pay your share.</p>
                {onAddExpense && <Button onClick={onAddExpense}>Add expense</Button>}
              </>
            ) : (
              debtsList
            )}
            {actionError && !modalOpen && <Alert tone="danger">{actionError}</Alert>}
          </div>
        </Modal>
        {shareModal}
        {razorpayModal}
      </>
    );
  }

  return (
    <div className="cu-expenses" ref={rootRef}>
      <div className="cu-exp-topbar">
        <div className="cu-exp-topbar-title">
          <h3>Expenses &amp; Share Splitting</h3>
          <p className="cu-exp-topbar-sub">
            Mark shares paid, split partial amounts, or cover one person’s share for another — tracking only.
          </p>
        </div>
        <div className="cu-exp-topbar-actions">
          <Button size="sm" onClick={() => { setActionError(''); setAdding(true); }}>
            Add expense
          </Button>
        </div>
      </div>

      <div className="cu-exp-balance-grid" aria-label="Group balances">
        {members.map((member) => {
          const val = balanceByUser.get(member.userId.toLowerCase()) ?? 0;
          const label = name(member.userId);
          const status = val > 0 ? 'Gets back' : val < 0 ? 'Owes overall' : 'All settled';
          return (
            <div key={member.userId} className="cu-exp-balance-card">
              <div className="cu-exp-balance-who">
                <UserAvatar id={member.userId} name={label} size={32} />
                <div className="cu-exp-balance-text">
                  <span className="cu-exp-balance-name">{label}</span>
                  <span className="cu-exp-balance-status">{status}</span>
                </div>
              </div>
              <span
                className={[
                  'cu-exp-balance-val',
                  val > 0 ? 'cu-exp-val-pos' : val < 0 ? 'cu-exp-val-neg' : '',
                ]
                  .filter(Boolean)
                  .join(' ')}
              >
                {val === 0 ? formatMoney(0, currency) : `${val > 0 ? '+' : '-'}${formatMoney(Math.abs(val), currency)}`}
              </span>
            </div>
          );
        })}
      </div>

      <div className="cu-exp-stats-strip">
        <span>Total spend: <strong>{formatMoney(summary.totalSpent, currency)}</strong> ({summary.openCount} open)</span>
        <span>You paid: <strong>{formatMoney(summary.paidByMe, currency)}</strong></span>
        <span>Your share: <strong>{formatMoney(summary.myShare, currency)}</strong></span>
        {summary.cancelledCount > 0 && <span>Cancelled: <strong>{summary.cancelledCount}</strong></span>}
      </div>

      {notices}
      {actionError && !adding && !editing && !cancelling && !modalOpen && !hasSplitSheet && (
        <Alert tone="danger">{actionError}</Alert>
      )}

      <div className={['cu-exp-workspace', hasSplitSheet ? 'cu-exp-workspace-split' : ''].filter(Boolean).join(' ')}>
        <div className="cu-exp-main-col">
          {expenses.items.length === 0 ? (
            <EmptyState
              icon={<Icon name="receipt" size={28} />}
              title="No expenses yet"
              description="Add a shared bill to see per-person progress bars and split shares GPay-style."
              action={
                <Button size="sm" onClick={() => { setActionError(''); setAdding(true); }}>
                  Add first expense
                </Button>
              }
            />
          ) : (
            <ul className="cu-exp-list">
              {expenses.items.map((expense) => {
                const isCancelled = expense.status === 'CANCELLED';
                const isCollapsed = isCancelled ? collapsedIds[expense.id] !== false : Boolean(collapsedIds[expense.id]);
                const dateLabel = formatExpenseDate(expense.createdAt);
                const isPayer = Boolean(user?.id && expense.paidBy.toLowerCase() === user.id.toLowerCase());
                const manageable = canManageExpense(expense, user?.id, user?.role);
                const canManageOtherShares = !isCancelled && (isPayer || isAdmin);
                const progress = getExpenseProgress(expense);
                const myId = user?.id ?? '';

                return (
                  <li
                    key={expense.id}
                    className={['cu-exp-card', isCancelled ? 'cu-exp-card-cancelled' : ''].filter(Boolean).join(' ')}
                  >
                    <div className="cu-exp-card-head">
                      <div className="cu-exp-card-head-top">
                        <div className="cu-exp-card-identity">
                          <span className="cu-exp-rupee-box" aria-hidden="true">₹</span>
                          <div className="cu-exp-card-main">
                            <span className="cu-exp-title">{expense.title}</span>
                            <span className="cu-exp-meta">
                              Paid by <strong>{name(expense.paidBy)}</strong>
                              {expense.splitType && ` · ${SPLIT_LABELS[expense.splitType]}`}
                              {dateLabel && ` · ${dateLabel}`}
                            </span>
                          </div>
                        </div>
                        <div className="cu-exp-amount-col">
                          <span className="cu-exp-total">{formatMoney(expense.amount, expense.currency)}</span>
                          <span
                            className={[
                              'cu-exp-status-text',
                              isCancelled
                                ? 'cu-exp-val-neg'
                                : progress.allSettled
                                  ? 'cu-exp-val-pos'
                                  : 'cu-exp-val-warn',
                            ]
                              .filter(Boolean)
                              .join(' ')}
                          >
                            {isCancelled
                              ? 'Cancelled'
                              : progress.allSettled
                                ? 'All settled'
                                : `${progress.paidCount} of ${progress.totalCount} paid`}
                          </span>
                        </div>
                      </div>

                      {!isCancelled && (
                        <div className="cu-exp-progress-wrap">
                          <div className="cu-exp-progress-meta">
                            <span>{formatMoney(progress.paidAmount, expense.currency)} settled</span>
                            <span>{formatMoney(progress.remainingAmount, expense.currency)} pending</span>
                          </div>
                          <div
                            className="cu-exp-progress-track"
                            role="progressbar"
                            aria-valuemin={0}
                            aria-valuemax={100}
                            aria-valuenow={progress.percent}
                            aria-label={`${progress.paidCount} of ${progress.totalCount} shares paid`}
                          >
                            <div className="cu-exp-progress-fill" style={{ width: `${progress.percent}%` }} />
                          </div>
                        </div>
                      )}

                      {expense.description && <p className="cu-exp-notes-inline">{expense.description}</p>}

                      <div className="cu-exp-card-controls">
                        <span className="cu-exp-hint">
                          {expense.splits.length} {expense.splits.length === 1 ? 'person' : 'people'}
                        </span>
                        <button
                          type="button"
                          className="cu-exp-link-btn"
                          onClick={() => setCollapsedIds((prev) => ({ ...prev, [expense.id]: !isCollapsed }))}
                        >
                          {isCollapsed ? 'Show shares' : 'Hide shares'}
                        </button>
                      </div>
                    </div>

                    {!isCollapsed && (
                      <>
                        <ul className="cu-exp-splits">
                          {expense.splits.map((split) => {
                            const label = name(split.userId);
                            const isOwnSplit = Boolean(user?.id && split.userId.toLowerCase() === user.id.toLowerCase());
                            const info = getSplitPaidAndRemaining(expense, split);
                            const rem = unitsToAmount(info.remainingUnits);
                            const detail = splitPaymentDetail(expense, split, name);
                            const showPayOwn = !isCancelled && !info.done && isOwnSplit;
                            const showManageOther = !isCancelled && !info.done && !isOwnSplit && canManageOtherShares;
                            const isSelectedRow =
                              sideState?.expenseId === expense.id
                              && (sideState.mode === 'behalf'
                                ? sideState.onBehalfOfUserId.toLowerCase() === split.userId.toLowerCase()
                                : sideState.fromUserId.toLowerCase() === split.userId.toLowerCase());

                            return (
                              <li
                                key={split.userId}
                                className={['cu-exp-share-row', isSelectedRow ? 'cu-exp-share-row-active' : '']
                                  .filter(Boolean)
                                  .join(' ')}
                              >
                                <div className="cu-exp-share-info">
                                  <UserAvatar id={split.userId} name={label} size={34} />
                                  <div className="cu-exp-share-text">
                                    <div className="cu-exp-share-head">
                                      <strong>{label}</strong>
                                      {info.done ? (
                                        <Badge tone="success">Paid ✓</Badge>
                                      ) : info.partial ? (
                                        <Badge tone="warning">
                                          Partial ({formatMoney(rem, expense.currency)} left)
                                        </Badge>
                                      ) : (
                                        <Badge tone="danger">Pending</Badge>
                                      )}
                                    </div>
                                    <span className="cu-exp-share-detail">{detail}</span>
                                  </div>
                                </div>
                                <div className="cu-exp-share-right">
                                  <span className="cu-exp-share-amount">{formatMoney(split.share, expense.currency)}</span>
                                  {showPayOwn && (
                                    <Button
                                      size="sm"
                                      onClick={() =>
                                        focusShareSheet({
                                          mode: 'direct',
                                          fromUserId: split.userId,
                                          toUserId: expense.paidBy,
                                          onBehalfOfUserId: '',
                                          expenseId: expense.id,
                                          amount: rem.toFixed(2),
                                          note: 'Paid via GPay',
                                        })
                                      }
                                    >
                                      Mark paid
                                    </Button>
                                  )}
                                  {showManageOther && (
                                    <>
                                      {!isPayer && (
                                        <Button
                                          size="sm"
                                          onClick={() =>
                                            focusShareSheet({
                                              mode: 'behalf',
                                              fromUserId: myId,
                                              toUserId: expense.paidBy,
                                              onBehalfOfUserId: split.userId,
                                              expenseId: expense.id,
                                              amount: rem.toFixed(2),
                                              note: 'Covered share',
                                            })
                                          }
                                        >
                                          Pay for {label}
                                        </Button>
                                      )}
                                      <Button
                                        size="sm"
                                        variant="secondary"
                                        onClick={() =>
                                          focusShareSheet({
                                            mode: 'direct',
                                            fromUserId: split.userId,
                                            toUserId: expense.paidBy,
                                            onBehalfOfUserId: '',
                                            expenseId: expense.id,
                                            amount: rem.toFixed(2),
                                            note: 'Paid via GPay',
                                          })
                                        }
                                      >
                                        Mark {label} paid
                                      </Button>
                                      {isPayer &&
                                        members.some(
                                          (m) =>
                                            m.userId.toLowerCase() !== expense.paidBy.toLowerCase()
                                            && m.userId.toLowerCase() !== split.userId.toLowerCase(),
                                        ) && (
                                          <Button
                                            size="sm"
                                            variant="secondary"
                                            onClick={() => {
                                              const fallbackCover = members.find(
                                                (m) =>
                                                  m.userId.toLowerCase() !== expense.paidBy.toLowerCase()
                                                  && m.userId.toLowerCase() !== split.userId.toLowerCase(),
                                              );
                                              focusShareSheet({
                                                mode: 'behalf',
                                                fromUserId: fallbackCover?.userId ?? '',
                                                toUserId: expense.paidBy,
                                                onBehalfOfUserId: split.userId,
                                                expenseId: expense.id,
                                                amount: rem.toFixed(2),
                                                note: 'Covered share',
                                              });
                                            }}
                                          >
                                            Paid by another
                                          </Button>
                                        )}
                                    </>
                                  )}
                                </div>
                              </li>
                            );
                          })}
                        </ul>

                        {manageable && (
                          <div className="cu-exp-card-footer">
                            <Button
                              size="sm"
                              variant="secondary"
                              onClick={() => { setActionError(''); setEditing(expense); }}
                            >
                              Edit
                            </Button>
                            <Button
                              size="sm"
                              variant="danger"
                              onClick={() => { setActionError(''); setCancelling(expense); }}
                            >
                              Cancel expense
                            </Button>
                          </div>
                        )}
                      </>
                    )}
                  </li>
                );
              })}
            </ul>
          )}

          <section className="cu-exp-panel-card">
            <div className="cu-exp-panel-head">
              <h4>Group Activity Preview</h4>
              <span className="cu-exp-panel-sub">Expenses &amp; share payments</span>
            </div>
            {activity.length === 0 ? (
              <p className="cu-exp-muted">No activity yet.</p>
            ) : (
              <ul className="cu-exp-activity">
                {activity.map((item) => (
                  <li key={item.id} className="cu-exp-activity-row">
                    <span
                      className={[
                        'cu-exp-activity-dot',
                        item.tone === 'success' ? 'cu-exp-activity-dot-success' : '',
                        item.tone === 'danger' ? 'cu-exp-activity-dot-danger' : '',
                      ]
                        .filter(Boolean)
                        .join(' ')}
                      aria-hidden="true"
                    />
                    <span className="cu-exp-activity-text">{item.text}</span>
                    <span className="cu-exp-activity-time">{formatExpenseDate(item.createdAt) ?? ''}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="cu-exp-panel-card">
            <div className="cu-exp-panel-head">
              <h4>Suggested transfers</h4>
              <span className="cu-exp-panel-sub">Fewest payments to settle up</span>
            </div>
            {balances.simplifiedDebts.length === 0 ? (
              <p className="cu-exp-muted">All caught up — no pending payments.</p>
            ) : (
              debtsList
            )}
          </section>
        </div>

        {hasSplitSheet && sideState && (
          <aside className="cu-exp-side-desktop">
            <div className={['cu-exp-panel-card', sidePulse ? 'cu-exp-panel-card-highlight' : ''].filter(Boolean).join(' ')}>
              <div className="cu-exp-panel-head">
                <h4>
                  {sideState.mode === 'behalf' ? 'Pay on Behalf of Someone' : 'Record a Share Payment'}
                </h4>
              </div>
              <p className="cu-exp-panel-sub">
                {selectedExpense
                  ? `For ${selectedExpense.title} — pick any row on the left to switch.`
                  : 'Pick any row on the left, or record a transfer below.'}
              </p>
              <SharePaymentForm
                idPrefix="side-settle"
                state={sideState}
                onChange={setSideState}
                onSubmit={(amount, units) => submitSharePayment(sideState, amount, units)}
                expenses={expenses.items}
                balances={balances}
                members={members}
                currentUserId={user?.id ?? ''}
                isAdmin={isAdmin}
                currency={currency}
                busy={busy}
                error={!adding && !editing && !cancelling && !modalOpen ? actionError : ''}
                memberName={name}
              />
            </div>
          </aside>
        )}
      </div>

      <div className="cu-exp-guide-grid">
        <div className="cu-exp-guide-card">
          <strong>Option A: Direct Payment (A → B)</strong>
          <p>
            Example: Ravi paid Priya ₹400 in cash or GPay. Ravi, Priya, or an admin taps <em>Mark paid</em> (partial amounts supported too).
          </p>
        </div>
        <div className="cu-exp-guide-card">
          <strong>Option B: Pay on Behalf of Someone</strong>
          <p>
            Example: You pay Priya ₹400 for Ravi. Ravi’s share turns green <em>Paid ✓</em>, and Ravi now owes You ₹400 instead.
          </p>
        </div>
      </div>

      {adding && (
        <AddExpenseModal
          client={client}
          members={members}
          currency={currency}
          onClose={() => setAdding(false)}
          onSaved={refresh}
        />
      )}

      <Modal open={Boolean(editing)} title="Edit expense" onClose={() => { if (!busy) setEditing(null); }}>
        {actionError && editing && <Alert tone="danger">{actionError}</Alert>}
        {editing && (
          <ExpenseForm
            members={members}
            currentUserId={user?.id ?? ''}
            currency={editing.currency || currency}
            editing={editing}
            busy={busy}
            memberName={name}
            onCancel={() => setEditing(null)}
            onSave={(draft) => void save(() => client.update(editing.id, draft), () => setEditing(null))}
          />
        )}
      </Modal>

      <Modal open={Boolean(cancelling)} title="Cancel expense" onClose={() => { if (!busy) setCancelling(null); }}>
        {actionError && cancelling && <Alert tone="danger">{actionError}</Alert>}
        {cancelling && (
          <div className="cu-exp-form">
            <p className="cu-exp-muted">
              Cancel <strong>{cancelling.title}</strong> ({formatMoney(cancelling.amount, cancelling.currency)})?
              It will stay visible as Cancelled and be removed from everyone’s balances.
            </p>
            <div className="cu-exp-modal-actions">
              <Button variant="secondary" disabled={busy} onClick={() => setCancelling(null)}>
                Keep it
              </Button>
              <Button
                variant="danger"
                disabled={busy}
                onClick={() => void save(() => client.cancel(cancelling.id), () => setCancelling(null))}
              >
                {busy ? 'Cancelling…' : 'Cancel expense'}
              </Button>
            </div>
          </div>
        )}
      </Modal>

      {shareModal}
      {razorpayModal}
    </div>
  );
}
