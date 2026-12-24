import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import grpc from '@grpc/grpc-js';
import { paymentHandlers } from '../src/grpc/paymentHandlers.js';
import { HttpError } from '../src/middleware/auth.js';

const pair = { group_id: randomUUID(), payer_id: randomUUID(), payee_id: randomUUID() };
const payment = { ...pair, amount_cents: 1234, payment_id: randomUUID() };

function fixture() {
  const members = [];
  const settlements = [];
  const pool = {
    async connect() { return this; },
    release() {},
    async query(sql, params) {
      if (sql.includes('FROM expenses')) return { rows: [{ id: 1, paid_by: pair.payee_id, amount_cents: 1234 }] };
      if (sql.includes('FROM expense_splits')) return { rows: [{ expense_id: 1, user_id: pair.payer_id, share_cents: 1234 }] };
      if (sql.includes('INSERT INTO settlements')) {
        const [, from_user_id, to_user_id, amount_cents, idempotency_key] = params;
        settlements.push({ id: randomUUID(), from_user_id, to_user_id, amount_cents, idempotency_key });
      }
      if (sql.includes('AND idempotency_key')) return { rows: settlements.filter(s => s.idempotency_key === params[2]) };
      return { rows: settlements };
    },
  };
  const groupAccess = { async requireMember(group, user) { members.push(user.userId); } };
  const handlers = paymentHandlers({ pool, groupAccess, balanceCache: { async invalidate() {} } });
  function invoke(name, request, CN = 'payment-service') {
    const getAuthContext = () => ({ sslPeerCertificate: { subject: { CN } } });
    return new Promise((resolve, reject) => handlers[name]({ request, getAuthContext },
      (err, result) => err ? reject(err) : resolve(result)));
  }
  return { invoke, members, settlements, groupAccess };
}

test('pair balance checks both members and returns directional INR paise', async () => {
  const { invoke, members } = fixture();
  assert.deepEqual(await invoke('GetPairBalance', pair), { amount_cents: 1234, currency: 'INR' });
  assert.deepEqual(members, [pair.payer_id, pair.payee_id]);
  const reverse = { ...pair, payer_id: pair.payee_id, payee_id: pair.payer_id };
  assert.equal((await invoke('GetPairBalance', reverse)).amount_cents, 0);
});

test('rejects other services and nonmembers', async () => {
  const { invoke, groupAccess, settlements } = fixture();
  const denied = { code: grpc.status.PERMISSION_DENIED };
  await assert.rejects(invoke('RecordSettlement', payment, 'auth-service'), denied);
  groupAccess.requireMember = async () => { throw new HttpError(403, 'Forbidden', 'Not a member'); };
  await assert.rejects(invoke('RecordSettlement', payment), denied);
  assert.equal(settlements.length, 0);
});

test('settlement retries recover the receipt and stale or changed amounts fail', async () => {
  const { invoke, settlements } = fixture();
  const receipt = await invoke('RecordSettlement', payment);
  assert.ok(receipt.settlement_id);
  assert.deepEqual(await invoke('RecordSettlement', payment), receipt);
  assert.equal((await invoke('GetPairBalance', pair)).amount_cents, 0);
  const conflict = { code: grpc.status.FAILED_PRECONDITION };
  await assert.rejects(invoke('RecordSettlement', { ...payment, amount_cents: 1 }), conflict);
  await assert.rejects(invoke('RecordSettlement', { ...payment, payment_id: randomUUID() }), conflict);
  assert.equal(settlements.length, 1);
});

test('rejects self-payment and unsafe amounts', async () => {
  const { invoke } = fixture();
  const invalid = { code: grpc.status.INVALID_ARGUMENT };
  await assert.rejects(invoke('GetPairBalance', { ...pair, payer_id: pair.payee_id }), invalid);
  for (const amount_cents of [0, -1, 1.5, 2 ** 53]) {
    await assert.rejects(invoke('RecordSettlement', { ...payment, amount_cents }), invalid);
  }
});
