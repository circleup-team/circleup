/** Posts nothing: the feature is off, or there is no Chat Service to talk to. */
export const noExpenseCards = { expenseCreated: async () => {}, expensesChanged: async () => {} };

const rupees = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/**
 * Tells the group's chat about a new expense. Best effort: the expense is already saved, so a chat
 * that is down or switched off (R-CHAT-1) is only logged.
 */
export function createExpenseChatCards(chatClient, log = console) {
  return {
    async expenseCreated(expense, actor) {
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

    /** An edit, cancellation or payment: whoever has the chat open loads the expense cards again. */
    async expensesChanged(groupId) {
      try {
        await chatClient.cardsChanged({ conversationId: groupId, type: 'CARD_TYPE_EXPENSE' });
      } catch (err) {
        log.warn('Could not refresh the expense cards of a group chat', { groupId, error: err.message });
      }
    },
  };
}
