import { HttpError } from '../middleware/auth.js';

function mapRuleRow(row) {
  return {
    id: row.id,
    scope: row.scope,
    scopeId: row.scope_id,
    expensesEnabled: row.expenses_enabled,
    // pg returns BIGINT as string to avoid precision loss; convert safe integers to Number.
    maxExpenseAmountCents:
      row.max_expense_amount_cents === null ? null : Number(row.max_expense_amount_cents),
    maxParticipantsPerExpense: row.max_participants_per_expense,
    updatedBy: row.updated_by,
    updatedAt: row.updated_at instanceof Date ? row.updated_at.toISOString() : row.updated_at,
  };
}

/**
 * Resolves effective rules with priority: ORG > REGION > GLOBAL.
 * Any null field in ORG or REGION falls back to the wider scope.
 */
export function resolveEffectiveRules(globalRow, regionRow, orgRow) {
  if (!globalRow) {
    throw new HttpError(500, 'Internal Server Error', 'GLOBAL expense rules row is missing');
  }
  const pick = (column) => orgRow?.[column] ?? regionRow?.[column] ?? globalRow[column];
  return {
    expensesEnabled: Boolean(pick('expenses_enabled')),
    maxExpenseAmountCents: Number(pick('max_expense_amount_cents')),
    maxParticipantsPerExpense: Number(pick('max_participants_per_expense')),
  };
}

export function createRulesService({ pool, cache }) {
  return {
    async listRules() {
      const { rows } = await pool.query(
        `SELECT id, scope, scope_id, expenses_enabled, max_expense_amount_cents,
                max_participants_per_expense, updated_by, updated_at
         FROM rules
         ORDER BY CASE scope WHEN 'GLOBAL' THEN 1 WHEN 'REGION' THEN 2 ELSE 3 END, scope_id ASC`
      );
      const items = rows.map(mapRuleRow);
      return { items, total: items.length };
    },

    async getEffectiveRules(orgId, region) {
      const cleanOrg = orgId?.trim() || null;
      const cleanRegion = region?.trim() || null;

      const cached = await cache.get(cleanOrg, cleanRegion);
      if (cached) return cached;

      const { rows } = await pool.query(
        `SELECT scope, scope_id, expenses_enabled, max_expense_amount_cents,
                max_participants_per_expense
         FROM rules
         WHERE (scope = 'GLOBAL' AND scope_id = 'GLOBAL')
            OR (scope = 'REGION' AND scope_id = $1)
            OR (scope = 'ORG' AND scope_id = $2)`,
        [cleanRegion || '', cleanOrg || '']
      );

      const globalRow = rows.find((r) => r.scope === 'GLOBAL');
      const regionRow = cleanRegion
        ? rows.find((r) => r.scope === 'REGION' && r.scope_id === cleanRegion)
        : undefined;
      const orgRow = cleanOrg
        ? rows.find((r) => r.scope === 'ORG' && r.scope_id === cleanOrg)
        : undefined;

      const effective = resolveEffectiveRules(globalRow, regionRow, orgRow);
      await cache.set(cleanOrg, cleanRegion, effective);
      return effective;
    },

    async updateRules(actorId, scope, scopeId, values) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');

        const existingRes = await client.query(
          `SELECT id, scope, scope_id, expenses_enabled, max_expense_amount_cents,
                  max_participants_per_expense, updated_by, updated_at
           FROM rules
           WHERE scope = $1 AND scope_id = $2
           FOR UPDATE`,
          [scope, scopeId]
        );
        const existing = existingRes.rows[0] ? mapRuleRow(existingRes.rows[0]) : null;

        const upsertRes = await client.query(
          `INSERT INTO rules (
             scope, scope_id, expenses_enabled, max_expense_amount_cents,
             max_participants_per_expense, updated_by, updated_at
           )
           VALUES ($1, $2, $3, $4, $5, $6, NOW())
           ON CONFLICT (scope, scope_id) DO UPDATE SET
             expenses_enabled             = EXCLUDED.expenses_enabled,
             max_expense_amount_cents     = EXCLUDED.max_expense_amount_cents,
             max_participants_per_expense = EXCLUDED.max_participants_per_expense,
             updated_by                   = EXCLUDED.updated_by,
             updated_at                   = NOW()
           RETURNING id, scope, scope_id, expenses_enabled, max_expense_amount_cents,
                     max_participants_per_expense, updated_by, updated_at`,
          [
            scope,
            scopeId,
            values.expensesEnabled,
            values.maxExpenseAmountCents,
            values.maxParticipantsPerExpense,
            actorId,
          ]
        );
        const updated = mapRuleRow(upsertRes.rows[0]);

        await client.query(
          `INSERT INTO audit_log (
             actor_id, action, target_scope, target_scope_id, old_value, new_value
           )
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [
            actorId,
            existing ? 'UPDATE_EXPENSE_RULES' : 'CREATE_EXPENSE_RULES',
            scope,
            scopeId,
            existing ? JSON.stringify(pickRuleValues(existing)) : null,
            JSON.stringify(pickRuleValues(updated)),
          ]
        );

        await client.query('COMMIT');
        await cache.invalidate(scope, scopeId);
        return updated;
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }
    },
  };
}

function pickRuleValues(rule) {
  return {
    expensesEnabled: rule.expensesEnabled,
    maxExpenseAmountCents: rule.maxExpenseAmountCents,
    maxParticipantsPerExpense: rule.maxParticipantsPerExpense,
  };
}
