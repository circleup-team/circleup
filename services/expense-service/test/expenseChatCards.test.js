import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createExpenseChatCards } from '../src/expenses/expenseChatCards.js';
import { createExpensesService } from '../src/expenses/expensesService.js';

const GROUP_ID = '11111111-1111-4111-8111-111111111111';
const EXPENSE_ID = '22222222-2222-4222-8222-222222222222';
const PAYER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const FRIEND = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const actor = { userId: PAYER, orgId: 'college-a', region: 'IN' };

function serviceWith(chatCards, { failInsert = false } = {}) {
  const queries = [];
  const client = {
    async query(sql, params) {
      queries.push({ sql, params });
      if (sql.includes('INSERT INTO expenses')) {
        if (failInsert) throw new Error('database is down');
        return {
          rows: [{
            id: EXPENSE_ID, group_id: GROUP_ID, paid_by: params[1], title: params[2], amount_cents: params[4],
            currency: params[5], split_type: params[6], status: 'OPEN',
          }],
        };
      }
      if (sql.includes('INSERT INTO expense_splits')) {
        return { rows: [{ user_id: params[1], share_cents: params[2], settled: params[3] }] };
      }
      return { rows: [] };
    },
    release() {},
  };
  const rulesService = {
    getEffectiveRules: async () => ({
      expensesEnabled: true, maxExpenseAmountCents: 100_000_000, maxParticipantsPerExpense: 50,
    }),
  };
  const service = createExpensesService({ pool: { connect: async () => client }, rulesService, chatCards });
  const create = async () => (await service.createExpense({
    groupId: GROUP_ID,
    actor,
    payload: {
      title: 'Dinner', description: null, amount: 123456.5, currency: 'INR', splitType: 'EQUAL', paidBy: PAYER,
      participants: [{ userId: PAYER }, { userId: FRIEND }],
    },
  })).expense;
  return { create, queries };
}

describe('expense cards in the group chat', () => {
  it('posts a new expense as its creator and stores how it was split', async () => {
    const cards = [];
    const { create, queries } = serviceWith(createExpenseChatCards({ postCard: async (card) => cards.push(card) }));
    const expense = await create();
    assert.equal(expense.splitType, 'EQUAL');
    assert.equal(queries.find(({ sql }) => sql.includes('INSERT INTO expenses')).params[6], 'EQUAL');
    assert.deepEqual(cards, [{
      conversationId: GROUP_ID, type: 'CARD_TYPE_EXPENSE', referenceId: EXPENSE_ID,
      preview: 'Expense: Dinner, INR 1,23,456.50', sender: actor,
    }]);
  });

  it('creates the expense when the chat is down, and only logs it', async () => {
    const warnings = [];
    const chat = { postCard: async () => { throw new Error('UNAVAILABLE'); } };
    const { create } = serviceWith(createExpenseChatCards(chat, {}, { warn: (...args) => warnings.push(args) }));
    assert.equal((await create()).id, EXPENSE_ID);
    await new Promise(setImmediate);
    assert.equal(warnings.length, 1);
  });

  it('refreshes the cards of the group after a change, and only logs a chat that is down', async () => {
    const changed = [];
    await createExpenseChatCards({ cardsChanged: async (cards) => changed.push(cards) }).expensesChanged(GROUP_ID);
    assert.deepEqual(changed, [{ conversationId: GROUP_ID, type: 'CARD_TYPE_EXPENSE' }]);
    const warnings = [];
    const down = { cardsChanged: async () => { throw new Error('UNAVAILABLE'); } };
    await createExpenseChatCards(down, {}, { warn: (...args) => warnings.push(args) }).expensesChanged(GROUP_ID);
    assert.equal(warnings.length, 1);
  });

  it('posts a payment as the one who paid, unless payment cards are off', async () => {
    const cards = [];
    const chat = { postCard: async (card) => cards.push(card) };
    const payment = { id: EXPENSE_ID, groupId: GROUP_ID, amount: 1500 };
    await createExpenseChatCards(chat, { payments: false }).paymentRecorded(payment, actor);
    assert.deepEqual(cards, []);
    await createExpenseChatCards(chat, { expenses: false }).paymentRecorded(payment, actor);
    assert.deepEqual(cards, [{
      conversationId: GROUP_ID, type: 'CARD_TYPE_PAYMENT', referenceId: EXPENSE_ID,
      preview: 'Payment: INR 1,500.00', sender: actor,
    }]);
  });

  it('does not wait for a slow chat', async () => {
    const { create } = serviceWith(createExpenseChatCards({ postCard: () => new Promise(() => {}) }));
    assert.equal((await create()).id, EXPENSE_ID);
  });

  it('posts nothing when the expense was not saved', async () => {
    let posted = 0;
    const { create } = serviceWith({ expenseCreated: async () => { posted += 1; } }, { failInsert: true });
    await assert.rejects(create());
    assert.equal(posted, 0);
  });
});
