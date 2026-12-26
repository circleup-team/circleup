import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer, type ViteDevServer } from 'vite';

const ME = 'me';
const RAVI = 'ravi';
const PRIYA = 'priya';

let vite: ViteDevServer;
test.before(async () => {
  vite = await createServer({ server: { middlewareMode: true }, appType: 'custom', optimizeDeps: { noDiscovery: true } });
});
test.after(async () => {
  await vite.close();
});

const expense = {
  id: 'e-1', title: 'Dinner', paidBy: RAVI, amount: 1200, currency: 'INR', status: 'OPEN', splitType: 'EQUAL',
  splits: [{ userId: ME, share: 400, outstanding: 400 }, { userId: RAVI, share: 400 }, { userId: PRIYA, share: 400 }],
};

async function render(overrides: object = {}, paymentRule: unknown = { paymentsEnabled: true, maxAmountPaise: 1_000_000 }): Promise<string> {
  const { ExpenseCardView } = await vite.ssrLoadModule('/src/features/chat/cards/ExpenseCard.tsx');
  return renderToStaticMarkup(React.createElement(ExpenseCardView, {
    message: {
      messageId: 'm-1', groupId: 'g-1', senderId: RAVI, type: 'EXPENSE', body: 'Expense: Dinner, INR 1,200.00',
      createdAt: '2026-12-24T09:00:00Z', deleted: false, referenceId: 'e-1',
    },
    own: false, read: false, chatEnabled: true, expense,
    host: {
      currentUserId: ME,
      memberName: (id: string) => ({ [RAVI]: 'Ravi', [PRIYA]: 'Priya' })[id] ?? 'You',
      authorizedFetch: async () => new Response(),
      onPayExpense: () => undefined,
      paymentRule,
    },
    ...overrides,
  }));
}

test('shows the total, the split, your share, and pays only what you owe on this expense', async () => {
  const html = await render();
  assert.match(html, /<strong>Dinner<\/strong>.*₹1,200\.00/);
  assert.match(html, /Paid by Ravi/);
  assert.match(html, /Split equally · 3 people/);
  assert.match(html, /Your share <strong>₹400\.00/);
  assert.match(html, /You owe <strong>₹400\.00<\/strong>/);
  assert.match(html, /<button[^>]*>(<span>)?Pay ₹400\.00/);
  assert.doesNotMatch(html, /Settle|in total/);
});

test('Pay follows the same payment rule and wording as Balances', async () => {
  const { PAYMENTS_DISABLED } = await vite.ssrLoadModule('/src/features/payments/onlinePayments.ts');
  const DISABLED = /<button[^>]*disabled=""[^>]*>(<span>)?Pay/;
  assert.doesNotMatch(await render(), DISABLED);

  const off = await render({}, { paymentsEnabled: false, maxAmountPaise: 1_000_000 });
  assert.match(off, DISABLED);
  assert.ok(off.includes(PAYMENTS_DISABLED));

  const overLimit = await render({}, { paymentsEnabled: true, maxAmountPaise: 39_999 });
  assert.match(overLimit, DISABLED);
  assert.match(overLimit, /Over online payment limit/);
  assert.doesNotMatch(await render({}, { paymentsEnabled: true, maxAmountPaise: 40_000 }), DISABLED);

  assert.match(await render({}, 'unavailable'), /Online payments unavailable/);
  const loading = await render({}, null);
  assert.match(loading, DISABLED);
  assert.doesNotMatch(loading, /Online payments/);
});

test('offers no payment once settled, to the payer, to outsiders of the split, or when cancelled', async () => {
  // Settled is about this expense, even while another one is still owed.
  const settled = await render({
    expense: { ...expense, splits: [{ userId: ME, share: 400, outstanding: 0 }, ...expense.splits.slice(1)] },
  });
  assert.match(settled, /You have paid your share/);
  const payer = await render({ expense: { ...expense, paidBy: ME } });
  assert.match(payer, /Paid by you/);
  const notIn = await render({ expense: { ...expense, splits: expense.splits.slice(1) } });
  assert.match(notIn, /You are not part of this expense/);
  const cancelled = await render({ expense: { ...expense, status: 'CANCELLED' } });
  assert.match(cancelled, /Cancelled/);
  for (const html of [settled, payer, notIn, cancelled]) assert.doesNotMatch(html, /<button/);
});

test('claims nothing about what is not known, and knows no split type for old expenses', async () => {
  const splits = expense.splits.map(({ userId, share }) => ({ userId, share }));
  const html = await render({ expense: { ...expense, splitType: null, splits } });
  assert.doesNotMatch(html, /have paid|You owe|<button/);
  assert.match(html, /<span>Split · 3 people/);
});

test('cards show the shared live expenses, and only their preview until those are loaded', async () => {
  const { ExpenseCard } = await vite.ssrLoadModule('/src/features/chat/cards/ExpenseCard.tsx');
  const card = (expenses: unknown) => renderToStaticMarkup(React.createElement(ExpenseCard, {
    message: {
      messageId: 'm-1', groupId: 'g-1', senderId: RAVI, type: 'EXPENSE', body: 'Expense: Dinner, INR 1,200.00',
      createdAt: '2026-12-24T09:00:00Z', deleted: false, referenceId: 'e-1',
    },
    own: false, read: false, chatEnabled: true,
    host: { currentUserId: ME, memberName: () => 'Ravi', authorizedFetch: async () => new Response(), expenses },
  }));
  assert.match(card(null), /Expense: Dinner, INR 1,200\.00/);
  assert.match(card({ byId: new Map([['e-1', expense]]) }), /You owe <strong>₹400\.00/);
  const paid = { ...expense, splits: [{ userId: ME, share: 400, outstanding: 0 }, ...expense.splits.slice(1)] };
  assert.match(card({ byId: new Map([['e-1', paid]]) }), /You have paid your share/);
});

test('the card shows how much is left, who has paid, and opens the expense', async () => {
  const splits = [
    { userId: ME, share: 400, outstanding: 400, paidAmount: 0, remainingAmount: 400 },
    { userId: RAVI, share: 400, outstanding: 0, paidAmount: 400, remainingAmount: 0 },
    { userId: PRIYA, share: 400, outstanding: 100, paidAmount: 300, remainingAmount: 100 },
  ];
  const html = await render({ expense: { ...expense, splits } });
  assert.match(html, /₹500\.00 left/);
  assert.match(html, /1 of 3 paid/);
  assert.equal(html.match(/cu-chat-expense-unpaid/g)?.length, 2);
  assert.doesNotMatch(html, /View details/);

  const paid = splits.map((split) => ({ ...split, outstanding: 0, paidAmount: 400, remainingAmount: 0 }));
  const done = await render({
    expense: { ...expense, splits: paid },
    host: { currentUserId: ME, memberName: () => 'Ravi', authorizedFetch: async () => new Response(), onOpenExpense: () => undefined },
  });
  assert.match(done, /All paid/);
  assert.doesNotMatch(done, /₹[\d.,]+ left/);
  assert.match(done, /View details/);
  assert.doesNotMatch(await render({ expense: { ...expense, status: 'CANCELLED' } }), /\d of \d paid|All paid/);
});

test('a new split asks only for the amount first; editing shows the split as it was made', async () => {
  const { SplitForm } = await vite.ssrLoadModule('/src/features/expenses/SplitForm.tsx');
  const form = (editing?: object) => renderToStaticMarkup(React.createElement(SplitForm, {
    members: [ME, RAVI, PRIYA].map((userId) => ({ userId })), currentUserId: ME, currency: 'INR', busy: false,
    memberName: (id: string) => id, onSave: () => undefined, onCancel: () => undefined, editing,
  }));
  const fresh = form();
  assert.match(fresh, /Enter amount to split/);
  assert.match(fresh, /<button[^>]*disabled=""[^>]*>(<span>)?Next/);
  assert.doesNotMatch(fresh, /What&#x27;s this for/);

  const edit = form({
    ...expense, splitType: 'SHARES', amount: 900,
    splits: [{ userId: ME, share: 300, shares: 1 }, { userId: RAVI, share: 600, shares: 2 }],
  });
  assert.match(edit, /aria-pressed="true"[^>]*>.*?Shares/s);
  assert.match(edit, /aria-label="Shares of ravi">2</);
  assert.doesNotMatch(edit, /Shares of priya/);
  assert.match(edit, /Save changes/);
});

test('after somebody has paid, an edit may lower the amount but not their share below that', async () => {
  const { SplitForm } = await vite.ssrLoadModule('/src/features/expenses/SplitForm.tsx');
  const { paidByOthers } = await vite.ssrLoadModule('/src/features/expenses/expenseLogic.ts');
  const paid = {
    ...expense,
    splits: [
      { userId: ME, share: 400, outstanding: 100, paidAmount: 300, remainingAmount: 100 },
      { userId: RAVI, share: 400, outstanding: 0, paidAmount: 400, remainingAmount: 0 },
      { userId: PRIYA, share: 400, outstanding: 400, paidAmount: 0, remainingAmount: 400 },
    ],
  };
  assert.deepEqual([...paidByOthers(paid)], [[ME, 30_000]], 'the payer’s own share is not a payment');
  assert.equal(paidByOthers(expense).size, 0, 'nobody has paid yet');

  const form = (editing: object) => renderToStaticMarkup(React.createElement(SplitForm, {
    members: [ME, RAVI, PRIYA].map((userId) => ({ userId })), currentUserId: RAVI, currency: 'INR', busy: false,
    memberName: (id: string) => id, onSave: () => undefined, onCancel: () => undefined, editing,
  }));
  const SAVE_OFF = /<button[^>]*disabled=""[^>]*>(<span>)?Save changes/;
  assert.doesNotMatch(form(paid), /already paid/);
  assert.doesNotMatch(form(paid), SAVE_OFF);
  const less = form({ ...paid, amount: 600 });
  assert.match(less, /me already paid ₹300\.00, so their share can’t be less/);
  assert.match(less, SAVE_OFF);
});

test('a CARDS_CHANGED frame names the group and a known card type', async () => {
  const { parseChatFrame } = await vite.ssrLoadModule('/src/features/chat/chatLogic.ts');
  const frame = { type: 'CARDS_CHANGED', groupId: 'g-1', cardType: 'EXPENSE' };
  assert.deepEqual(parseChatFrame(JSON.stringify(frame)), frame);
  assert.equal(parseChatFrame({ ...frame, cardType: 'NOPE' }), null);
});
