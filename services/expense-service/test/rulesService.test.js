import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import grpc from '@grpc/grpc-js';
import protoLoader from '@grpc/proto-loader';
import { config } from '../src/config.js';
import { createExpenseGrpcServer, startGrpcServer } from '../src/grpc/expenseGrpcServer.js';
import { buildRulesCacheKey } from '../src/redis.js';
import { createRulesService, resolveEffectiveRules } from '../src/rules/rulesService.js';
import { validateScopeParams, validateUpdateRulesBody } from '../src/rules/rulesValidation.js';

const GLOBAL_ROW = {
  scope: 'GLOBAL',
  scope_id: 'GLOBAL',
  expenses_enabled: true,
  max_expense_amount_cents: '10000000',
  max_participants_per_expense: 50,
};

describe('resolveEffectiveRules', () => {
  it('returns GLOBAL values and converts BIGINT strings to numbers', () => {
    assert.deepEqual(resolveEffectiveRules(GLOBAL_ROW, undefined, undefined), {
      expensesEnabled: true,
      maxExpenseAmountCents: 10000000,
      maxParticipantsPerExpense: 50,
    });
  });

  it('merges ORG > REGION > GLOBAL per field', () => {
    const regionRow = {
      scope: 'REGION',
      scope_id: 'IN',
      expenses_enabled: true,
      max_expense_amount_cents: '5000000',
      max_participants_per_expense: null,
    };
    const orgRow = {
      scope: 'ORG',
      scope_id: 'college-a',
      expenses_enabled: false,
      max_expense_amount_cents: null,
      max_participants_per_expense: 12,
    };

    assert.deepEqual(resolveEffectiveRules(GLOBAL_ROW, regionRow, orgRow), {
      expensesEnabled: false,        // from ORG
      maxExpenseAmountCents: 5000000, // from REGION
      maxParticipantsPerExpense: 12,  // from ORG
    });
  });

  it('throws 500 when GLOBAL row is missing', () => {
    assert.throws(
      () => resolveEffectiveRules(undefined, undefined, undefined),
      (err) => err.status === 500
    );
  });
});

describe('rulesValidation', () => {
  it('normalizes valid scope parameters', () => {
    assert.deepEqual(validateScopeParams('region', 'IN'), { scope: 'REGION', scopeId: 'IN' });
    assert.deepEqual(validateScopeParams('global', 'GLOBAL'), { scope: 'GLOBAL', scopeId: 'GLOBAL' });
  });

  it('rejects invalid scope or mismatched GLOBAL scopeId', () => {
    assert.throws(() => validateScopeParams('TEAM', 't1'), (err) => err.status === 400);
    assert.throws(() => validateScopeParams('GLOBAL', 'IN'), (err) => err.status === 400);
  });

  it('requires all fields for GLOBAL and enforces min bounds', () => {
    assert.throws(
      () => validateUpdateRulesBody('GLOBAL', { expensesEnabled: true }),
      (err) => err.status === 400 && err.fieldErrors.length === 2
    );
    assert.throws(
      () => validateUpdateRulesBody('REGION', { maxParticipantsPerExpense: 1 }),
      (err) => err.status === 400 && err.fieldErrors[0].field === 'maxParticipantsPerExpense'
    );
    assert.throws(
      () => validateUpdateRulesBody('REGION', { maxExpenseAmountCents: 0 }),
      (err) => err.status === 400 && err.fieldErrors[0].field === 'maxExpenseAmountCents'
    );
    assert.deepEqual(validateUpdateRulesBody('REGION', { maxExpenseAmountCents: 250000 }), {
      expensesEnabled: null,
      maxExpenseAmountCents: 250000,
      maxParticipantsPerExpense: null,
    });
  });
});

describe('buildRulesCacheKey', () => {
  it('uses _ for missing org/region and encodes reserved characters', () => {
    assert.equal(buildRulesCacheKey(null, null), 'circleup:expense:rules:org:_:region:_');
    assert.equal(buildRulesCacheKey('org:1', 'us east'), 'circleup:expense:rules:org:org%3A1:region:us%20east');
  });
});

describe('createRulesService caching and audit logging', () => {
  it('serves cache hits without querying DB and invalidates on update', async () => {
    const store = new Map();
    const invalidated = [];
    const queries = [];

    const cache = {
      async get(org, region) {
        return store.get(buildRulesCacheKey(org, region)) || null;
      },
      async set(org, region, value) {
        store.set(buildRulesCacheKey(org, region), value);
      },
      async invalidate(scope, scopeId) {
        invalidated.push({ scope, scopeId });
        store.clear();
      },
    };

    const fakeClient = {
      async query(sql, params) {
        queries.push({ sql, params });
        if (sql.includes('FROM rules') && sql.includes('FOR UPDATE')) {
          return { rows: [] };
        }
        if (sql.includes('INSERT INTO rules')) {
          return {
            rows: [
              {
                id: '11111111-1111-1111-1111-111111111111',
                scope: params[0],
                scope_id: params[1],
                expenses_enabled: params[2],
                max_expense_amount_cents: params[3] === null ? null : String(params[3]),
                max_participants_per_expense: params[4],
                updated_by: params[5],
                updated_at: new Date('2026-12-21T00:00:00.000Z'),
              },
            ],
          };
        }
        return { rows: [] };
      },
      release() {},
    };

    let dbReads = 0;
    const pool = {
      async query() {
        dbReads += 1;
        return { rows: [GLOBAL_ROW] };
      },
      async connect() {
        return fakeClient;
      },
    };

    const service = createRulesService({ pool, cache });

    const first = await service.getEffectiveRules('org-1', 'IN');
    assert.equal(dbReads, 1);
    assert.equal(first.maxExpenseAmountCents, 10000000);

    const second = await service.getEffectiveRules('org-1', 'IN');
    assert.equal(dbReads, 1);
    assert.deepEqual(second, first);

    await service.updateRules('22222222-2222-2222-2222-222222222222', 'ORG', 'org-1', {
      expensesEnabled: false,
      maxExpenseAmountCents: null,
      maxParticipantsPerExpense: null,
    });
    assert.equal(invalidated.length, 1);
    assert.deepEqual(invalidated[0], { scope: 'ORG', scopeId: 'org-1' });
    const auditInsert = queries.find((q) => q.sql.includes('INSERT INTO audit_log'));
    assert.ok(auditInsert);
    assert.equal(auditInsert.params[1], 'CREATE_EXPENSE_RULES');
  });
});

describe('expenseGrpcServer', () => {
  it('serves ExpenseService.GetRules using proto/src/main/proto/expense.proto', async () => {
    const fakeRulesService = {
      async getEffectiveRules(orgId, region) {
        return {
          expensesEnabled: orgId !== 'disabled-org',
          maxExpenseAmountCents: region === 'IN' ? 500000 : 10000000,
          maxParticipantsPerExpense: 25,
        };
      },
    };

    const server = createExpenseGrpcServer(fakeRulesService, config.protoPath);
    const port = await startGrpcServer(server, 0);

    const def = protoLoader.loadSync(config.protoPath, { keepCase: true, longs: Number, defaults: true });
    const ExpenseClient = grpc.loadPackageDefinition(def).circleup.expense.v1.ExpenseService;
    const client = new ExpenseClient(`127.0.0.1:${port}`, grpc.credentials.createInsecure());

    try {
      const response = await new Promise((resolve, reject) => {
        client.GetRules({ region: 'IN', org_id: 'disabled-org' }, (err, res) => {
          if (err) reject(err);
          else resolve(res);
        });
      });

      assert.deepEqual(response, {
        expenses_enabled: false,
        max_expense_amount_cents: 500000,
        max_participants_per_expense: 25,
      });
    } finally {
      client.close();
      await new Promise((resolve) => server.tryShutdown(resolve));
    }
  });
});
