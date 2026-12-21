import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import grpc from '@grpc/grpc-js';
import protoLoader from '@grpc/proto-loader';
import { config } from '../src/config.js';
import { createMediaGrpcServer, startGrpcServer } from '../src/grpc/mediaGrpcServer.js';
import { buildRulesCacheKey } from '../src/redis.js';
import { createRulesService, resolveEffectiveRules } from '../src/rules/rulesService.js';
import { validateScopeParams, validateUpdateRulesBody } from '../src/rules/rulesValidation.js';

const GLOBAL_ROW = {
  scope: 'GLOBAL',
  scope_id: 'GLOBAL',
  media_enabled: true,
  max_file_size_mb: 10,
  max_albums_per_group: 20,
  max_items_per_album: 100,
};

describe('resolveEffectiveRules', () => {
  it('returns GLOBAL values when no overrides exist', () => {
    assert.deepEqual(resolveEffectiveRules(GLOBAL_ROW, undefined, undefined), {
      mediaEnabled: true,
      maxFileSizeMb: 10,
      maxAlbumsPerGroup: 20,
      maxItemsPerAlbum: 100,
    });
  });

  it('merges ORG > REGION > GLOBAL per field', () => {
    const regionRow = {
      scope: 'REGION',
      scope_id: 'IN',
      media_enabled: true,
      max_file_size_mb: 25,
      max_albums_per_group: null,
      max_items_per_album: 50,
    };
    const orgRow = {
      scope: 'ORG',
      scope_id: 'college-a',
      media_enabled: false,
      max_file_size_mb: null,
      max_albums_per_group: null,
      max_items_per_album: null,
    };

    assert.deepEqual(resolveEffectiveRules(GLOBAL_ROW, regionRow, orgRow), {
      mediaEnabled: false,       // from ORG
      maxFileSizeMb: 25,         // from REGION
      maxAlbumsPerGroup: 20,     // from GLOBAL
      maxItemsPerAlbum: 50,      // from REGION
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

  it('requires all fields for GLOBAL and positive integers', () => {
    assert.throws(
      () => validateUpdateRulesBody('GLOBAL', { mediaEnabled: true }),
      (err) => err.status === 400 && err.fieldErrors.length === 3
    );
    assert.throws(
      () => validateUpdateRulesBody('REGION', { maxFileSizeMb: 0 }),
      (err) => err.status === 400 && err.fieldErrors[0].field === 'maxFileSizeMb'
    );
    assert.deepEqual(validateUpdateRulesBody('REGION', { maxFileSizeMb: 15 }), {
      mediaEnabled: null,
      maxFileSizeMb: 15,
      maxAlbumsPerGroup: null,
      maxItemsPerAlbum: null,
    });
  });
});

describe('buildRulesCacheKey', () => {
  it('uses _ for missing org/region and encodes reserved characters', () => {
    assert.equal(buildRulesCacheKey(null, null), 'circleup:media:rules:org:_:region:_');
    assert.equal(buildRulesCacheKey('org:1', 'us east'), 'circleup:media:rules:org:org%3A1:region:us%20east');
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
                media_enabled: params[2],
                max_file_size_mb: params[3],
                max_albums_per_group: params[4],
                max_items_per_album: params[5],
                updated_by: params[6],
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

    // First call hits DB and populates cache
    const first = await service.getEffectiveRules('org-1', 'IN');
    assert.equal(dbReads, 1);
    assert.equal(first.maxFileSizeMb, 10);

    // Second call hits cache
    const second = await service.getEffectiveRules('org-1', 'IN');
    assert.equal(dbReads, 1);
    assert.deepEqual(second, first);

    // Update writes audit_log and invalidates cache
    await service.updateRules('22222222-2222-2222-2222-222222222222', 'ORG', 'org-1', {
      mediaEnabled: false,
      maxFileSizeMb: null,
      maxAlbumsPerGroup: null,
      maxItemsPerAlbum: null,
    });
    assert.equal(invalidated.length, 1);
    assert.deepEqual(invalidated[0], { scope: 'ORG', scopeId: 'org-1' });
    const auditInsert = queries.find((q) => q.sql.includes('INSERT INTO audit_log'));
    assert.ok(auditInsert);
    assert.equal(auditInsert.params[1], 'CREATE_MEDIA_RULES');
    assert.equal(auditInsert.params[4], null);
  });
});

describe('mediaGrpcServer', () => {
  it('serves MediaService.GetRules using proto/src/main/proto/media.proto', async () => {
    const fakeRulesService = {
      async getEffectiveRules(orgId, region) {
        return {
          mediaEnabled: orgId !== 'disabled-org',
          maxFileSizeMb: region === 'IN' ? 25 : 10,
          maxAlbumsPerGroup: 20,
          maxItemsPerAlbum: 100,
        };
      },
    };

    const server = createMediaGrpcServer(fakeRulesService, config.protoPath);
    const port = await startGrpcServer(server, 0);

    const def = protoLoader.loadSync(config.protoPath, { keepCase: true, longs: Number, defaults: true });
    const MediaClient = grpc.loadPackageDefinition(def).circleup.media.v1.MediaService;
    const client = new MediaClient(`127.0.0.1:${port}`, grpc.credentials.createInsecure());

    try {
      const response = await new Promise((resolve, reject) => {
        client.GetRules({ region: 'IN', org_id: 'disabled-org' }, (err, res) => {
          if (err) reject(err);
          else resolve(res);
        });
      });

      assert.deepEqual(response, {
        media_enabled: false,
        max_file_size_mb: 25,
        max_albums_per_group: 20,
        max_items_per_album: 100,
      });
    } finally {
      client.close();
      await new Promise((resolve) => server.tryShutdown(resolve));
    }
  });
});
