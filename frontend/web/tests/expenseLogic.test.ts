import assert from 'node:assert/strict';
import test from 'node:test';
import {
  canDeleteExpense,
  canEditExpense,
  isFinished,
  listedExpenses,
  computeDraftSplitPreview,
  expenseShares,
  formatExpenseDate,
  formatMoney,
  initialSharesForEdit,
  ownOpenShares,
  progressOf,
  restOfSplit,
  splitPaymentDetail,
  type Expense,
} from '../src/features/expenses/expenseLogic.ts';

const ME = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const RAVI = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
const PRIYA = 'cccccccc-cccc-cccc-cccc-cccccccccccc';

test('formatMoney formats INR and falls back cleanly for other currencies', () => {
  assert.match(formatMoney(1200, 'INR'), /1,200\.00/);
  assert.match(formatMoney(45.5, 'USD'), /45\.50/);
});

test('formatExpenseDate formats today, yesterday, and earlier dates', () => {
  const now = new Date('2026-12-26T12:00:00Z');
  assert.equal(formatExpenseDate('2026-12-26T08:00:00Z', now), 'Today');
  assert.equal(formatExpenseDate('2026-12-25T18:00:00Z', now), 'Yesterday');
  assert.equal(formatExpenseDate('2026-12-20T10:00:00Z', now), '20 Dec');
  assert.equal(formatExpenseDate(null, now), null);
});

test('computeDraftSplitPreview matches EQUAL rounding rules', () => {
  const preview = computeDraftSplitPreview('100', 'EQUAL', [ME, RAVI, PRIYA], {});
  assert.equal(preview.isValid, true);
  assert.equal(preview.leftoverDistributed, 0.01);
  assert.equal(preview.sharesByUser[ME], 33.34);
  assert.equal(preview.sharesByUser[RAVI], 33.33);
  assert.equal(preview.sharesByUser[PRIYA], 33.33);
});

test('computeDraftSplitPreview tracks remaining and over amounts for AMOUNT splits', () => {
  const under = computeDraftSplitPreview('100', 'AMOUNT', [ME, RAVI], { [ME]: '40', [RAVI]: '35.50' });
  assert.equal(under.isValid, false);
  assert.equal(under.remainingUnits, 2450);

  const over = computeDraftSplitPreview('100', 'AMOUNT', [ME, RAVI], { [ME]: '60', [RAVI]: '50' });
  assert.equal(over.isValid, false);
  assert.equal(over.remainingUnits, -1000);

  const exact = computeDraftSplitPreview('100', 'AMOUNT', [ME, RAVI], { [ME]: '60.25', [RAVI]: '39.75' });
  assert.equal(exact.isValid, true);
  assert.equal(exact.remainingUnits, 0);
  assert.equal(exact.sharesByUser[ME], 60.25);
});

test('computeDraftSplitPreview handles PERCENT validation and largest-remainder rounding', () => {
  const bad = computeDraftSplitPreview('100', 'PERCENT', [ME, RAVI], { [ME]: '50', [RAVI]: '40' });
  assert.equal(bad.isValid, false);
  assert.equal(bad.remainingUnits, 1000);

  const exact = computeDraftSplitPreview('0.02', 'PERCENT', [ME, RAVI, PRIYA], {
    [ME]: '33.33',
    [RAVI]: '33.33',
    [PRIYA]: '33.34',
  });
  assert.equal(exact.isValid, true);
  assert.equal(exact.sharesByUser[ME], 0.01);
  assert.equal(exact.sharesByUser[RAVI], 0);
  assert.equal(exact.sharesByUser[PRIYA], 0.01);
});

test('initialSharesForEdit pre-fills AMOUNT and PERCENT shares cleanly', () => {
  const amountShares = initialSharesForEdit({
    id: '1',
    title: 'Lunch',
    paidBy: ME,
    amount: 100,
    currency: 'INR',
    status: 'OPEN',
    splitType: 'AMOUNT',
    splits: [
      { userId: ME, share: 60 },
      { userId: RAVI, share: 40 },
    ],
  });
  assert.deepEqual(amountShares, { [ME]: '60.00', [RAVI]: '40.00' });

  const pctShares = initialSharesForEdit({
    id: '2',
    title: 'Dinner',
    paidBy: ME,
    amount: 100,
    currency: 'INR',
    status: 'OPEN',
    splitType: 'PERCENT',
    splits: [
      { userId: ME, share: 33.34 },
      { userId: RAVI, share: 33.33 },
      { userId: PRIYA, share: 33.33 },
    ],
  });
  assert.deepEqual(pctShares, { [ME]: '33.34', [RAVI]: '33.33', [PRIYA]: '33.33' });
});

test('only the creator edits an expense; an admin may delete it once it is fully paid', () => {
  const expense = (outstanding: number, over: object = {}) =>
    ({
      id: 'e', title: 'e', paidBy: RAVI, createdBy: ME, amount: 100, currency: 'INR', status: 'OPEN', removedAt: null,
      splits: [
        { userId: RAVI, share: 50, outstanding: 0, settled: true },
        { userId: ME, share: 50, outstanding, settled: outstanding === 0 },
      ],
      ...over,
    }) as Expense;
  const [open, paid] = [expense(50), expense(0)];
  assert.equal(canEditExpense(open, ME.toUpperCase()), true);
  assert.equal(canEditExpense(open, RAVI), false, 'paying the bill is not enough');
  assert.equal(canEditExpense(expense(50, { createdBy: undefined }), RAVI), true, 'an older server only names the payer');
  assert.equal(canEditExpense(expense(50, { status: 'CANCELLED' }), ME), false);

  assert.equal(canDeleteExpense(open, ME, false), true);
  assert.equal(canDeleteExpense(open, PRIYA, true), false);
  assert.equal(canDeleteExpense(paid, PRIYA, true), true);
  assert.equal(canDeleteExpense(paid, PRIYA, false), false);
  assert.equal(canDeleteExpense(expense(50, { status: 'CANCELLED' }), PRIYA, true), false);
  assert.equal(canDeleteExpense(expense(0, { removedAt: '2026-12-26T10:00:00Z' }), ME, true), false, 'already deleted');
});

test('a deleted expense leaves the list, unless something is owed on it again', () => {
  const expense = (id: string, outstanding: number, over: object = {}) =>
    ({
      id, title: id, paidBy: ME, amount: 100, currency: 'INR', status: 'OPEN', removedAt: null,
      splits: [
        { userId: ME, share: 50, outstanding: 0, settled: true },
        { userId: RAVI, share: 50, outstanding, settled: outstanding === 0 },
      ],
      ...over,
    }) as Expense;
  const removedAt = '2026-12-26T10:00:00Z';
  const all = [
    expense('open', 50),
    expense('paid', 0),
    expense('paid, deleted', 0, { removedAt }),
    expense('cancelled', 50, { status: 'CANCELLED' }),
    expense('cancelled, deleted', 50, { status: 'CANCELLED', removedAt }),
    expense('owed again', 50, { removedAt }),
  ];
  assert.deepEqual(listedExpenses(all).map(({ id }) => id), ['open', 'paid', 'cancelled', 'owed again']);
  assert.deepEqual(all.slice(0, 4).map(isFinished), [false, true, true, true]);
});

test('progressOf and splitPaymentDetail track payer, direct, partial, and covered shares', () => {
  const names: Record<string, string> = { [ME]: 'You', [RAVI]: 'Ravi', [PRIYA]: 'Priya' };
  const nameOf = (id: string) => names[id] ?? id;
  const expense = {
    id: 'e1',
    title: 'Dinner',
    paidBy: PRIYA,
    amount: 1200,
    currency: 'INR',
    status: 'OPEN',
    splits: [
      { userId: PRIYA, share: 400, paidAmount: 400, settled: true, payments: [] },
      {
        userId: RAVI,
        share: 400,
        paidAmount: 400,
        settled: true,
        payments: [
          { id: 'p1', fromUserId: ME, toUserId: PRIYA, onBehalfOfUserId: RAVI, amount: 400, note: 'Covered share' },
        ],
      },
      {
        userId: ME,
        share: 400,
        paidAmount: 150,
        settled: false,
        payments: [{ id: 'p2', fromUserId: ME, toUserId: PRIYA, amount: 150, note: 'Paid via GPay' }],
      },
    ],
  };

  assert.deepEqual(progressOf(expenseShares(expense)), {
    paidUnits: 95000,
    remainingUnits: 25000,
    paidCount: 2,
    percent: 79,
  });

  assert.equal(splitPaymentDetail(expense, expense.splits[0], nameOf), 'Paid the bill');
  assert.equal(splitPaymentDetail(expense, expense.splits[1], nameOf), 'Paid by You for Ravi · Covered share');
  assert.match(splitPaymentDetail(expense, expense.splits[2], nameOf), /150\.00 paid · .*250\.00 left/);
});

test('the last person without a part takes what is left', () => {
  assert.deepEqual(restOfSplit('1000', 'PERCENT', [ME, RAVI], { [ME]: '59' }), { userId: RAVI, value: '41' });
  assert.deepEqual(restOfSplit('100', 'AMOUNT', [ME, RAVI, PRIYA], { [ME]: '33.', [PRIYA]: '33.35' }), { userId: RAVI, value: '33.65' });
  assert.equal(restOfSplit('100', 'AMOUNT', [ME, RAVI, PRIYA], { [ME]: '50' }), null);
  assert.equal(restOfSplit('100', 'AMOUNT', [ME, RAVI], { [ME]: '120' }), null);
  assert.equal(restOfSplit('100', 'AMOUNT', [ME, RAVI], {}), null);
  assert.equal(restOfSplit('100', 'EQUAL', [ME, RAVI], { [ME]: '1' }), null);
});

test('SHARES splits by weight, gives leftover paise to the biggest remainders, and is kept for editing', () => {
  const preview = computeDraftSplitPreview('100', 'SHARES', [ME, RAVI, PRIYA], { [RAVI]: '3', [PRIYA]: '2' });
  assert.equal(preview.isValid, true);
  assert.deepEqual(preview.sharesByUser, { [ME]: 16.67, [RAVI]: 50, [PRIYA]: 33.33 });
  assert.equal(computeDraftSplitPreview('100', 'SHARES', [ME], { [ME]: '0' }).isValid, false);
  assert.deepEqual(
    initialSharesForEdit({
      id: 'e', title: 'Cab', paidBy: ME, amount: 90, currency: 'INR', splitType: 'SHARES', status: 'OPEN',
      splits: [{ userId: ME, share: 30, shares: 1 }, { userId: RAVI, share: 60, shares: 2 }],
    } as never),
    { [ME]: '1', [RAVI]: '2' },
  );
});

test('the progress of an expense follows what is still open, also when a payment named no expense', () => {
  const cab = {
    id: 'cab', title: 'Cab', paidBy: ME, amount: 90, currency: 'INR', splitType: 'EQUAL', status: 'OPEN',
    splits: [
      { userId: ME, share: 30, paidAmount: 30, remainingAmount: 0 },
      { userId: RAVI, share: 30, outstanding: 20, paidAmount: 10, remainingAmount: 20 },
      { userId: PRIYA, share: 30, outstanding: 0, paidAmount: 0, remainingAmount: 30 },
    ],
  } as never;
  const { paidUnits, remainingUnits, paidCount, percent } = progressOf(expenseShares(cab));
  assert.deepEqual([paidUnits, remainingUnits, paidCount, percent], [7000, 2000, 2, 77]);
});

test('ownOpenShares lists what the user still owes one member, expense by expense', () => {
  const expense = (id: string, paidBy: string, status: 'OPEN' | 'CANCELLED', outstanding: number) => ({
    id,
    title: id,
    paidBy,
    amount: 200,
    currency: 'INR',
    status,
    splits: [
      { userId: paidBy, share: 100 },
      { userId: ME, share: 100, outstanding },
    ],
  });
  const expenses = [
    expense('part', RAVI, 'OPEN', 40),
    expense('paid', RAVI, 'OPEN', 0),
    expense('cancelled', RAVI, 'CANCELLED', 100),
    expense('to someone else', PRIYA, 'OPEN', 100),
  ];
  assert.deepEqual(
    ownOpenShares(expenses, ME.toUpperCase(), RAVI).map(({ expense: { id }, units }) => [id, units]),
    [['part', 4000]],
  );
  assert.deepEqual(ownOpenShares(expenses, PRIYA, RAVI), []);
});
