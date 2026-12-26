import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildExpenseActivityFeed,
  canManageExpense,
  computeDraftSplitPreview,
  expenseShares,
  formatExpenseDate,
  formatMoney,
  formatSettlementActivity,
  getExpenseProgress,
  initialSharesForEdit,
  ownOpenShares,
  progressOf,
  restOfSplit,
  splitPaymentDetail,
  summarizeExpenses,
  validatePartialSettlement,
  validateSharePaymentForm,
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

test('summarizeExpenses ignores cancelled expenses and totals spend, paid, share, and net balance', () => {
  const summary = summarizeExpenses(
    [
      {
        id: '1',
        title: 'Dinner',
        paidBy: ME,
        amount: 900,
        currency: 'INR',
        status: 'OPEN',
        splits: [
          { userId: ME, share: 300 },
          { userId: RAVI, share: 300 },
          { userId: PRIYA, share: 300 },
        ],
      },
      {
        id: '2',
        title: 'Cab',
        paidBy: RAVI,
        amount: 200,
        currency: 'INR',
        status: 'OPEN',
        splits: [
          { userId: ME, share: 100 },
          { userId: RAVI, share: 100 },
        ],
      },
      {
        id: '3',
        title: 'Wrong entry',
        paidBy: ME,
        amount: 5000,
        currency: 'INR',
        status: 'CANCELLED',
        splits: [{ userId: ME, share: 5000 }],
      },
    ],
    ME.toUpperCase(),
    [{ userId: ME, netAmount: 500 }],
  );

  assert.equal(summary.openCount, 2);
  assert.equal(summary.cancelledCount, 1);
  assert.equal(summary.totalSpent, 1100);
  assert.equal(summary.paidByMe, 900);
  assert.equal(summary.myShare, 400);
  assert.equal(summary.myNetBalance, 500);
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

test('validatePartialSettlement supports partial and full amounts and rejects invalid ones', () => {
  const partial = validatePartialSettlement('300.50', 750, 'INR');
  assert.equal(partial.ok, true);
  if (partial.ok) {
    assert.equal(partial.amount, 300.5);
    assert.equal(partial.units, 30050);
    assert.equal(partial.remaining, 449.5);
  }

  const full = validatePartialSettlement('750', 750, 'INR');
  assert.equal(full.ok, true);
  if (full.ok) assert.equal(full.remaining, 0);

  assert.equal(validatePartialSettlement('750.01', 750, 'INR').ok, false);
  assert.equal(validatePartialSettlement('0', 750, 'INR').ok, false);
  assert.equal(validatePartialSettlement('10.123', 750, 'INR').ok, false);
});

test('canManageExpense allows payer or admin only on open expenses', () => {
  assert.equal(canManageExpense({ status: 'OPEN', paidBy: ME }, ME.toUpperCase(), 'USER'), true);
  assert.equal(canManageExpense({ status: 'OPEN', paidBy: RAVI }, ME, 'ADMIN'), true);
  assert.equal(canManageExpense({ status: 'OPEN', paidBy: RAVI }, ME, 'USER'), false);
  assert.equal(canManageExpense({ status: 'CANCELLED', paidBy: ME }, ME, 'ADMIN'), false);
});

test('getExpenseProgress and splitPaymentDetail track payer, direct, partial, and covered shares', () => {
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

  const progress = getExpenseProgress(expense);
  assert.equal(progress.paidCount, 2);
  assert.equal(progress.totalCount, 3);
  assert.equal(progress.paidAmount, 950);
  assert.equal(progress.remainingAmount, 250);
  assert.equal(progress.percent, 79);
  assert.equal(progress.allSettled, false);

  assert.equal(splitPaymentDetail(expense, expense.splits[0], nameOf), 'Paid the bill');
  assert.equal(splitPaymentDetail(expense, expense.splits[1], nameOf), 'Paid by You for Ravi · Covered share');
  assert.match(splitPaymentDetail(expense, expense.splits[2], nameOf), /150\.00 paid · .*250\.00 left/);
});

test('validateSharePaymentForm validates direct and pay-for-someone rules', () => {
  assert.equal(validateSharePaymentForm('direct', ME, ME, '', '100', 400).ok, false);
  assert.equal(validateSharePaymentForm('behalf', ME, PRIYA, ME, '100', 400).ok, false);
  assert.equal(validateSharePaymentForm('behalf', ME, PRIYA, PRIYA, '100', 400).ok, false);
  assert.equal(validateSharePaymentForm('behalf', ME, PRIYA, RAVI, '401', 400).ok, false);
  const ok = validateSharePaymentForm('behalf', ME, PRIYA, RAVI, '250', 400);
  assert.equal(ok.ok, true);
  if (ok.ok) assert.equal(ok.remaining, 150);
});

test('formatSettlementActivity says who paid whom', () => {
  const names: Record<string, string> = { [ME]: 'You', [RAVI]: 'Ravi', [PRIYA]: 'Priya' };
  const nameOf = (id: string) => names[id] ?? id;

  assert.match(
    formatSettlementActivity(
      { fromUserId: ME, toUserId: PRIYA, onBehalfOfUserId: RAVI, amount: 400, currency: 'INR', note: 'Covered share' },
      nameOf,
    ),
    /You covered .*400\.00 of Ravi’s share to Priya · Covered share/,
  );
  assert.match(
    formatSettlementActivity(
      { fromUserId: RAVI, toUserId: PRIYA, onBehalfOfUserId: null, amount: 200, currency: 'INR', note: 'Cash' },
      nameOf,
    ),
    /Ravi paid Priya .*200\.00 · Cash/,
  );

});

test('buildExpenseActivityFeed merges expenses and share payments newest first', () => {
  const names: Record<string, string> = { [ME]: 'You', [RAVI]: 'Ravi', [PRIYA]: 'Priya' };
  const nameOf = (id: string) => names[id] ?? id;
  const feed = buildExpenseActivityFeed(
    [
      {
        id: 'e1',
        title: 'Dinner',
        paidBy: PRIYA,
        amount: 1200,
        currency: 'INR',
        status: 'OPEN',
        splitType: 'EQUAL',
        splits: [
          { userId: PRIYA, share: 400 },
          { userId: ME, share: 400 },
          { userId: RAVI, share: 400 },
        ],
        createdAt: '2026-12-26T10:00:00Z',
      },
    ],
    [
      {
        id: 's1',
        groupId: 'g1',
        fromUserId: ME,
        toUserId: PRIYA,
        onBehalfOfUserId: RAVI,
        amount: 400,
        currency: 'INR',
        note: 'Covered share',
        createdAt: '2026-12-26T11:00:00Z',
      },
    ],
    nameOf,
  );
  assert.equal(feed.length, 2);
  assert.equal(feed[0].tone, 'success');
  assert.match(feed[0].text, /You covered .*400\.00 of Ravi’s share to Priya/);
  assert.equal(feed[1].tone, 'neutral');
  assert.match(feed[1].text, /Priya added Dinner .*1,200\.00 .*400\.00 each/);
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
