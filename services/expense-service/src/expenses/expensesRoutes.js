import { Router } from 'express';
import { requireUser } from '../middleware/auth.js';
import {
  validateCreateExpenseBody,
  validateSplitPreviewBody,
  validateUuid,
} from './expensesValidation.js';

export function createExpensesRouter(expensesService) {
  const router = Router();

  router.post('/api/v1/expenses/preview-split', requireUser, (req, res) => {
    const data = validateSplitPreviewBody(req.body);
    res.json(expensesService.previewSplit(data));
  });

  router.post('/api/v1/groups/:groupId/expenses', requireUser, async (req, res) => {
    const groupId = validateUuid(req.params.groupId, 'groupId');
    const payload = validateCreateExpenseBody(req.body, req.currentUser.userId);
    const created = await expensesService.createExpense({ groupId, actor: req.currentUser, payload });
    res.status(201).json(created);
  });

  router.get('/api/v1/groups/:groupId/expenses', requireUser, async (req, res) => {
    const groupId = validateUuid(req.params.groupId, 'groupId');
    res.json(await expensesService.listGroupExpenses(groupId));
  });

  router.get('/api/v1/expenses/:expenseId', requireUser, async (req, res) => {
    const expenseId = validateUuid(req.params.expenseId, 'expenseId');
    res.json(await expensesService.getExpense(expenseId));
  });

  router.delete('/api/v1/expenses/:expenseId', requireUser, async (req, res) => {
    const expenseId = validateUuid(req.params.expenseId, 'expenseId');
    res.json(await expensesService.cancelExpense(expenseId, req.currentUser));
  });

  return router;
}
