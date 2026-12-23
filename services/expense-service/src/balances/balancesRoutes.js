import { Router } from 'express';
import { validateUuid } from '../expenses/expensesValidation.js';
import { requireUser } from '../middleware/auth.js';
import { noGroupAccessCheck } from '../security/groupAccess.js';

export function createBalancesRouter(balancesService, groupAccess = noGroupAccessCheck) {
  const router = Router();

  // Get net balances and simplified debt transfers for a group (FR-EXP-07, 08).
  router.get('/api/v1/groups/:groupId/balances', requireUser, async (req, res) => {
    const groupId = validateUuid(req.params.groupId, 'groupId');
    await groupAccess.requireMember(groupId, req.currentUser);
    const result = await balancesService.getGroupBalances(groupId);
    res.json(result);
  });

  return router;
}
