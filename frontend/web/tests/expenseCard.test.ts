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
  splits: [{ userId: ME, share: 400 }, { userId: RAVI, share: 400 }, { userId: PRIYA, share: 400 }],
};
const debt = (toUserId: string, amount: number) => ({ fromUserId: ME, toUserId, amount });

async function render(overrides: object = {}, paymentRule: unknown = { paymentsEnabled: true, maxAmountPaise: 1_000_000 }): Promise<string> {
  const { ExpenseCardView } = await vite.ssrLoadModule('/src/features/chat/cards/ExpenseCard.tsx');
  return renderToStaticMarkup(React.createElement(ExpenseCardView, {
    message: {
      messageId: 'm-1', groupId: 'g-1', senderId: RAVI, type: 'EXPENSE', body: 'Expense: Dinner, INR 1,200.00',
      createdAt: '2026-12-24T09:00:00Z', deleted: false, referenceId: 'e-1',
    },
    own: false, read: false, chatEnabled: true, expense, debts: [debt(RAVI, 650)],
    host: {
      currentUserId: ME,
      memberName: (id: string) => ({ [RAVI]: 'Ravi', [PRIYA]: 'Priya' })[id] ?? 'You',
      authorizedFetch: async () => new Response(),
      onSettleUp: () => undefined,
      paymentRule,
    },
    ...overrides,
  }));
}

test('shows the total, the split, your share and what you owe in total', async () => {
  const html = await render();
  assert.match(html, /<strong>Dinner<\/strong>.*₹1,200\.00/);
  assert.match(html, /Paid by Ravi/);
  assert.match(html, /Split equally · 3 people/);
  assert.match(html, /Your share <strong>₹400\.00/);
  assert.match(html, /You owe Ravi <strong>₹650\.00<\/strong> in total/);
  assert.match(html, /<button[^>]*>(<span>)?Settle ₹650\.00/);
});

test('Settle follows the same payment rule and wording as Balances', async () => {
  const { PAYMENTS_DISABLED } = await vite.ssrLoadModule('/src/features/payments/onlinePayments.ts');
  const DISABLED = /<button[^>]*disabled=""[^>]*>(<span>)?Settle/;
  assert.doesNotMatch(await render(), DISABLED);

  const off = await render({}, { paymentsEnabled: false, maxAmountPaise: 1_000_000 });
  assert.match(off, DISABLED);
  assert.ok(off.includes(PAYMENTS_DISABLED));

  const overLimit = await render({}, { paymentsEnabled: true, maxAmountPaise: 64_999 });
  assert.match(overLimit, DISABLED);
  assert.match(overLimit, /Over online payment limit/);
  assert.doesNotMatch(await render({}, { paymentsEnabled: true, maxAmountPaise: 65_000 }), DISABLED);

  assert.match(await render({}, 'unavailable'), /Online payments unavailable/);
  const loading = await render({}, null);
  assert.match(loading, DISABLED);
  assert.doesNotMatch(loading, /Online payments/);
});

test('settling goes to whoever the simplified debts say, the payer first', async () => {
  const { debtToSettle } = await vite.ssrLoadModule('/src/features/expenses/expensesClient.ts');
  assert.equal(debtToSettle([debt(PRIYA, 1), debt(RAVI, 2)], ME, RAVI).toUserId, RAVI);
  assert.equal(debtToSettle([debt(PRIYA, 1)], ME, RAVI).toUserId, PRIYA);
  assert.equal(debtToSettle([{ fromUserId: RAVI, toUserId: ME, amount: 3 }], ME, RAVI), null);
});

test('offers no payment once settled, to the payer, to outsiders of the split, or when cancelled', async () => {
  const settled = await render({ debts: [] });
  assert.match(settled, /You are settled up/);
  const payer = await render({ expense: { ...expense, paidBy: ME } });
  assert.match(payer, /Paid by you/);
  const notIn = await render({ expense: { ...expense, splits: expense.splits.slice(1) } });
  assert.match(notIn, /You are not part of this expense/);
  const cancelled = await render({ expense: { ...expense, status: 'CANCELLED' } });
  assert.match(cancelled, /Cancelled/);
  for (const html of [settled, payer, notIn, cancelled]) assert.doesNotMatch(html, /<button/);
});

test('claims nothing about debts that could not be loaded, and knows no split type for old expenses', async () => {
  const html = await render({ debts: undefined, expense: { ...expense, splitType: null } });
  assert.doesNotMatch(html, /settled up|You owe|<button/);
  assert.match(html, /<span>Split · 3 people/);
});
