import { formatRupees } from './splitEngine.js';

/** Sends nothing: the feature is off, or there is no Group Service to talk to. */
export const noReminders = { enabled: false, send: async () => [] };

/** Reminds people of a share they have not paid, through the notifications of Group Service. */
export function createExpenseReminders(groupClient, log = console) {
  return {
    enabled: true,

    /**
     * @param {{ id: string, groupId: string, title: string, currency: string }} expense
     * @param {{ userId: string, remainingAmount: number }[]} unpaid
     * @returns {Promise<string[]>} the users who were notified
     */
    async send(expense, unpaid) {
      const sent = await Promise.all(unpaid.map(async ({ userId, remainingAmount }) => {
        try {
          const count = await groupClient.notifyUsers({
            userIds: [userId],
            title: 'Payment reminder',
            message: `${expense.currency} ${formatRupees(Math.round(remainingAmount * 100))} is still to be paid for "${expense.title}".`,
            type: 'EXPENSE_REMINDER',
            data: { groupId: expense.groupId, expenseId: expense.id },
          });
          return count > 0 ? userId : null;
        } catch (err) {
          log.warn('Could not send an expense reminder', { expenseId: expense.id, error: err.message });
          return null;
        }
      }));
      return sent.filter(Boolean);
    },
  };
}
