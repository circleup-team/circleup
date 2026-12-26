import { Router } from 'express';
import { HttpError, requireUser } from '../middleware/auth.js';
import { noGroupAccessCheck } from '../security/groupAccess.js';
import {
  validateCreateExpenseBody,
  validateSplitPreviewBody,
  validateUuid,
} from './expensesValidation.js';

function peopleOf(payload) {
  return [payload.paidBy, ...payload.participants.map((participant) => participant.userId)];
}

async function assertGroupMembers(
  groupAccess,
  groupId,
  actor,
  payload,
  { actorConfirmed = false, checkPayer = true } = {},
) {
  if (!groupAccess.enforcing) return;
  const confirmed = new Set();
  if (actorConfirmed && actor?.userId) confirmed.add(actor.userId.toLowerCase());

  const ensureMember = async (userId, roleLabel) => {
    const normalized = userId.toLowerCase();
    if (confirmed.has(normalized)) return;
    try {
      await groupAccess.requireMember(groupId, { userId: normalized });
    } catch (err) {
      if (err instanceof HttpError && err.status === 403) {
        throw new HttpError(400, 'Bad Request', `The selected ${roleLabel} is not a member of this group`);
      }
      throw err;
    }
    confirmed.add(normalized);
  };

  if (checkPayer) {
    await ensureMember(payload.paidBy, 'payer');
  }
  for (const participant of payload.participants) {
    await ensureMember(participant.userId, 'participant');
  }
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
    await assertGroupMembers(groupAccess, groupId, req.currentUser, payload, { actorConfirmed: true });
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
    await groupAccess.requireMember(expense.groupId, actor);
    const payload = validateCreateExpenseBody(req.body, expense.paidBy);
    await groupAccess.requireMember(expense.groupId, actor, peopleOf(payload));
    await assertGroupMembers(groupAccess, expense.groupId, actor, payload, {
      actorConfirmed: true,
      checkPayer: false,
    });
    res.json(await expensesService.updateExpense({ expenseId, groupId: expense.groupId, actor, payload }));
  });

  router.post('/api/v1/expenses/:expenseId/remind', requireUser, async (req, res) => {
    const expenseId = validateUuid(req.params.expenseId, 'expenseId');
    const expense = await expensesService.getExpense(expenseId);
    await groupAccess.requireMember(expense.groupId, req.currentUser);
    res.json(await expensesService.remindUnpaid({ expense, actor: req.currentUser }));
  });

  // Cancels an expense; ?remove=true also takes it out of the list.
  router.delete('/api/v1/expenses/:expenseId', requireUser, async (req, res) => {
    const expenseId = validateUuid(req.params.expenseId, 'expenseId');
    // Platform admins may delete fully paid expenses of groups they are not in.
    let isAdmin = req.currentUser.role === 'ADMIN';
    if (groupAccess.enforcing && !isAdmin) {
      const expense = await expensesService.getExpense(expenseId);
      isAdmin = ['OWNER', 'ADMIN'].includes(await groupAccess.requireMember(expense.groupId, req.currentUser));
    }
    const remove = req.query.remove === 'true';
    res.json(await expensesService.cancelExpense(expenseId, req.currentUser, { remove, isAdmin }));
  });

  return router;
}
