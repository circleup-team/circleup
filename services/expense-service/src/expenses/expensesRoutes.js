import { Router } from 'express';
import { requireUser } from '../middleware/auth.js';
import { noGroupAccessCheck } from '../security/groupAccess.js';
import {
  validateCreateExpenseBody,
  validateSplitPreviewBody,
  validateUuid,
} from './expensesValidation.js';

function peopleOf(payload) {
  return [payload.paidBy, ...payload.participants.map((participant) => participant.userId)];
}

export function createExpensesRouter(expensesService, groupAccess = noGroupAccessCheck) {
  const router = Router();

  router.post('/api/v1/expenses/preview-split', requireUser, (req, res) => {
    const data = validateSplitPreviewBody(req.body);
    res.json(expensesService.previewSplit(data));
  });

  router.post('/api/v1/groups/:groupId/expenses', requireUser, async (req, res) => {
    const groupId = validateUuid(req.params.groupId, 'groupId');
    const payload = validateCreateExpenseBody(req.body, req.currentUser.userId);
    await groupAccess.requireMember(groupId, req.currentUser, peopleOf(payload));
    const header = req.get('Idempotency-Key');
    const key = header === undefined ? null : validateUuid(header, 'Idempotency-Key').toLowerCase();
    const { expense, created } = await expensesService.createExpense({ groupId, actor: req.currentUser, payload, key });
    res.status(created ? 201 : 200).json(expense);
  });

  router.get('/api/v1/groups/:groupId/expenses', requireUser, async (req, res) => {
    const groupId = validateUuid(req.params.groupId, 'groupId');
    await groupAccess.requireMember(groupId, req.currentUser);
    res.json(await expensesService.listGroupExpenses(groupId));
  });

  router.get('/api/v1/expenses/:expenseId', requireUser, async (req, res) => {
    const expenseId = validateUuid(req.params.expenseId, 'expenseId');
    const expense = await expensesService.getExpense(expenseId);
    await groupAccess.requireMember(expense.groupId, req.currentUser);
    res.json(expense);
  });

  router.put('/api/v1/expenses/:expenseId', requireUser, async (req, res) => {
    const expenseId = validateUuid(req.params.expenseId, 'expenseId');
    const actor = req.currentUser;
    const expense = await expensesService.getExpense(expenseId);
    if (actor.role !== 'ADMIN') await groupAccess.requireMember(expense.groupId, actor);
    const payload = validateCreateExpenseBody(req.body, expense.paidBy);
    if (actor.role !== 'ADMIN') await groupAccess.requireMember(expense.groupId, actor, peopleOf(payload));
    payload.participants = payload.participants.map((item) => ({
      ...item, userId: item.userId.trim().toLowerCase(),
    }));
    res.json(await expensesService.updateExpense({ expenseId, groupId: expense.groupId, actor, payload }));
  });

  router.delete('/api/v1/expenses/:expenseId', requireUser, async (req, res) => {
    const expenseId = validateUuid(req.params.expenseId, 'expenseId');
    // Platform admins may cancel expenses of groups they are not in.
    if (groupAccess.enforcing && req.currentUser.role !== 'ADMIN') {
      const expense = await expensesService.getExpense(expenseId);
      await groupAccess.requireMember(expense.groupId, req.currentUser);
    }
    res.json(await expensesService.cancelExpense(expenseId, req.currentUser));
  });

  return router;
}
