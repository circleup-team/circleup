/** Posts nothing: the feature is off, or there is no Chat Service to talk to. */
export const noExpenseCards = {
  expenseCreated: async () => {},
  paymentRecorded: async () => {},
  expensesChanged: async () => {},
};

const rupees = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/**
 * Tells the chat about new expenses and payments. Best effort: they are already saved, so a chat
 * that is down or switched off (R-CHAT-1) is only logged.
 *
 * @param {{ expenses?: boolean, payments?: boolean }} on which cards are switched on
 */
export function createExpenseChatCards(chatClient, { expenses = true, payments = true } = {}, log = console) {
  return {
    async expenseCreated(expense, actor) {
      if (!expenses) return;
      try {
        await chatClient.postCard({
          conversationId: expense.groupId,
          type: 'CARD_TYPE_EXPENSE',
          referenceId: expense.id,
          preview: `Expense: ${expense.title}, ${expense.currency} ${rupees.format(expense.amount)}`,
          sender: actor,
        });
      } catch (err) {
        log.warn('Could not post the expense to the group chat', {
          expenseId: expense.id,
          groupId: expense.groupId,
          error: err.message,
        });
      }
    },

    /** @param {{ id: string, groupId: string, amount: number }} payment from `sender` to the other */
    async paymentRecorded(payment, sender) {
      if (!payments) return;
      try {
        await chatClient.postCard({
          conversationId: payment.groupId,
          type: 'CARD_TYPE_PAYMENT',
          referenceId: payment.id,
          preview: `Payment: INR ${rupees.format(payment.amount)}`,
          sender,
        });
      } catch (err) {
        log.warn('Could not post the payment to the group chat', {
          settlementId: payment.id,
          groupId: payment.groupId,
          error: err.message,
        });
      }
    },

    /** An edit, cancellation or payment: whoever has the chat open loads the expense cards again. */
    async expensesChanged(groupId) {
      if (!expenses) return;
      try {
        await chatClient.cardsChanged({ conversationId: groupId, type: 'CARD_TYPE_EXPENSE' });
      } catch (err) {
        log.warn('Could not refresh the expense cards of a group chat', { groupId, error: err.message });
      }
    },
  };
}
