import { Router } from 'express';
import { requireAdmin, requireUser } from '../middleware/auth.js';
import { validateScopeParams, validateUpdateRulesBody } from './rulesValidation.js';

export function createRulesRouter(rulesService) {
  const router = Router();

  // Admin: list all rule rows (GLOBAL, REGION, ORG).
  router.get('/api/v1/admin/expense/rules', requireAdmin, async (_req, res) => {
    const result = await rulesService.listRules();
    res.json(result);
  });

  // Admin: create or replace rules for a given scope and scopeId.
  router.put('/api/v1/admin/expense/rules/:scope/:scopeId', requireAdmin, async (req, res) => {
    const { scope, scopeId } = validateScopeParams(req.params.scope, req.params.scopeId);
    const values = validateUpdateRulesBody(scope, req.body);
    const updated = await rulesService.updateRules(req.currentUser.userId, scope, scopeId, values);
    res.json(updated);
  });

  // Authenticated user: get resolved rules (ORG > REGION > GLOBAL) from gateway headers.
  router.get('/api/v1/expense/rules/effective', requireUser, async (req, res) => {
    const effective = await rulesService.getEffectiveRules(
      req.currentUser.orgId,
      req.currentUser.region
    );
    res.json(effective);
  });

  return router;
}
