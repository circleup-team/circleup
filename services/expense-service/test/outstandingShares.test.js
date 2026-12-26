import assert from 'node:assert/strict';
import { test } from 'node:test';
import { computeOutstandingShares } from '../src/balances/outstandingShares.js';

const expense = (id, minute, amount, paidBy = 'asha', status = 'OPEN') =>
  ({ id, paid_by: paidBy, amount_cents: String(amount), status, created_at: new Date(Date.UTC(2026, 11, 25, 17, minute)) });
const split = (expenseId, userId, share) => ({ expense_id: expenseId, user_id: userId, share_cents: String(share) });
const paid = (from, to, amount) => ({ from_user_id: from, to_user_id: to, amount_cents: String(amount) });
const at = (minute, payment) => ({ ...payment, created_at: new Date(Date.UTC(2026, 11, 25, 17, minute)) });
const shares = (id) => [split(id, 'asha', 16667), split(id, 'ravi', 16667), split(id, 'meera', 16666)];

test('two alike expenses with a payment between them each keep their own status', () => {
  // Two expenses that look the same: the first was paid, together with an older one.
  const expenses = [expense('dinner-2', 50, 50000), expense('dinner-1', 40, 50000), expense('old', 1, 32000)];
  const splits = [split('old', 'asha', 16000), split('old', 'ravi', 16000), ...shares('dinner-1'), ...shares('dinner-2')];
  const left = computeOutstandingShares(expenses, splits, [paid('ravi', 'asha', 32667)]);
  assert.equal(left.get('old:ravi'), 0);
  assert.equal(left.get('dinner-1:ravi'), 0);
  assert.equal(left.get('dinner-2:ravi'), 16667);
  assert.equal(left.get('dinner-1:meera'), 16666);
  assert.equal(left.has('dinner-1:asha'), false, 'the payer owes nothing on their own expense');
});

test('a partial payment leaves the rest on the newest shares', () => {
  const left = computeOutstandingShares([expense('a', 1, 200), expense('b', 2, 200)],
    [split('a', 'x', 100), split('a', 'asha', 100), split('b', 'x', 100), split('b', 'asha', 100)],
    [paid('x', 'asha', 130)]);
  assert.deepEqual([left.get('a:x'), left.get('b:x')], [0, 70]);
});

test('being owed money elsewhere does not pay a share; settling the balance does, for both', () => {
  const expenses = [expense('a', 1, 200), expense('b', 2, 200, 'x')];
  const splits = [split('a', 'x', 100), split('a', 'asha', 100), split('b', 'x', 100), split('b', 'asha', 100)];
  const even = computeOutstandingShares(expenses, splits);
  assert.deepEqual([even.get('a:x'), even.get('b:asha')], [100, 100]);

  // x owes 100 and is owed 60: paying the 40 of the balance settles both, and a later expense is open again.
  const uneven = [expense('a', 1, 200), expense('b', 2, 120, 'x'), expense('c', 9, 50)];
  const unevenSplits = [split('a', 'x', 100), split('a', 'asha', 100), split('b', 'x', 60), split('b', 'asha', 60), split('c', 'x', 50)];
  const settled = computeOutstandingShares(uneven, unevenSplits, [at(5, paid('x', 'asha', 40))]);
  assert.deepEqual([settled.get('a:x'), settled.get('b:asha'), settled.get('c:x')], [0, 0, 50]);

  const elsewhere = computeOutstandingShares([expense('a', 1, 100)], [split('a', 'x', 100)], [paid('x', 'meera', 100)]);
  assert.equal(elsewhere.get('a:x'), 0);
});

test('a payment for one expense counts on that share only, also when paid for somebody else', () => {
  const expenses = [expense('a', 1, 200), expense('b', 2, 200)];
  const splits = [split('a', 'x', 100), split('a', 'y', 100), split('b', 'x', 100), split('b', 'y', 100)];
  const left = computeOutstandingShares(expenses, splits, [
    { ...paid('x', 'asha', 100), expense_id: 'b' },
    { ...paid('x', 'asha', 30), expense_id: 'a', on_behalf_of_user_id: 'y' },
  ]);
  assert.deepEqual(['a:x', 'b:x', 'a:y', 'b:y'].map((key) => left.get(key)), [100, 0, 70, 100]);
});

test('receiving a payment does not pay the receiver\'s own shares while others still owe them', () => {
  const expenses = [expense('a', 1, 300), expense('b', 2, 100, 'x')];
  const splits = [split('a', 'x', 100), split('a', 'y', 100), split('a', 'asha', 100), split('b', 'asha', 100)];
  const left = computeOutstandingShares(expenses, splits, [at(3, paid('y', 'asha', 10))]);
  assert.deepEqual(['a:x', 'a:y', 'b:asha'].map((key) => left.get(key)), [100, 90, 100]);
});

test('what was paid too much covers the next share', () => {
  const expenses = [expense('a', 1, 100), expense('b', 9, 100)];
  const left = computeOutstandingShares(expenses, [split('a', 'x', 100), split('b', 'x', 100)], [at(5, paid('x', 'asha', 130))]);
  assert.deepEqual([left.get('a:x'), left.get('b:x')], [0, 70]);
});

test('a cancelled expense is owed by nobody', () => {
  const left = computeOutstandingShares([expense('a', 1, 100, 'asha', 'CANCELLED')], [split('a', 'x', 100)]);
  assert.equal(left.size, 0);
});
