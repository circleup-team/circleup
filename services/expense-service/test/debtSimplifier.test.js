import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  computeNetBalances,
  formatNetBalances,
  simplifyDebts,
} from '../src/balances/debtSimplifier.js';

const U1 = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const U2 = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
const U3 = 'cccccccc-cccc-cccc-cccc-cccccccccccc';

describe('debtSimplifier', () => {
  it('computes net balances, ignores CANCELLED expenses, and subtracts settlements', () => {
    const expenses = [
      { id: 'e1', paid_by: U1, amount_cents: '10000', status: 'OPEN' },      // +100.00 to U1
      { id: 'e2', paid_by: U2, amount_cents: '5000', status: 'CANCELLED' },  // ignored
    ];
    const splits = [
      { expense_id: 'e1', user_id: U1, share_cents: '3334' },
      { expense_id: 'e1', user_id: U2, share_cents: '3333' },
      { expense_id: 'e1', user_id: U3, share_cents: '3333' },
      { expense_id: 'e2', user_id: U1, share_cents: '5000' }, // ignored
    ];
    const settlements = [
      { from_user_id: U2, to_user_id: U1, amount_cents: '2000' }, // U2 paid U1 Rs 20.00
    ];

    const net = computeNetBalances(expenses, splits, settlements);
    assert.deepEqual(formatNetBalances(net), [
      { userId: U1, netAmount: 46.66 },
      { userId: U2, netAmount: -13.33 },
      { userId: U3, netAmount: -33.33 },
    ]);

    const transfers = simplifyDebts(net);
    assert.deepEqual(transfers, [
      { fromUserId: U3, toUserId: U1, amount: 33.33 },
      { fromUserId: U2, toUserId: U1, amount: 13.33 },
    ]);
  });

  it('simplifies a chain A -> B -> C into a single transfer', () => {
    // U1 owes U2 Rs 50, U2 owes U3 Rs 50 -> U1 pays U3 Rs 50 directly.
    const net = new Map([
      [U1, -5000],
      [U2, 0],
      [U3, 5000],
    ]);

    assert.deepEqual(simplifyDebts(net), [
      { fromUserId: U1, toUserId: U3, amount: 50 },
    ]);
  });

  it('returns empty transfers when everyone is settled', () => {
    const net = new Map([
      [U1, 0],
      [U2, 0],
    ]);
    assert.deepEqual(simplifyDebts(net), []);
  });
});
