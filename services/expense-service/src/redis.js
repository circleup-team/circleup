import { createClient } from 'redis';
import { config } from './config.js';

export const RULES_KEY_PREFIX = 'circleup:expense:rules';
export const BALANCE_KEY_PREFIX = 'circleup:expense:balances';

function encodeSegment(value) {
  if (!value) return '_';
  return encodeURIComponent(value);
}

export function buildRulesCacheKey(orgId, region) {
  return `${RULES_KEY_PREFIX}:org:${encodeSegment(orgId)}:region:${encodeSegment(region)}`;
}

export function buildBalanceCacheKey(groupId) {
  return `${BALANCE_KEY_PREFIX}:${groupId}`;
}

export async function connectRedis(url = config.redis.url) {
  const client = createClient({ url });
  client.on('error', (err) => {
    console.warn('Redis client error:', err.message);
  });
  await client.connect();
  return client;
}

export function createRulesCache(redisClient, ttlSeconds = config.redis.rulesTtlSeconds) {
  async function scanAndDelete(pattern) {
    if (!redisClient) return;
    let cursor = '0';
    do {
      const result = await redisClient.scan(cursor, { MATCH: pattern, COUNT: 100 });
      cursor = String(result.cursor);
      if (result.keys.length > 0) {
        await redisClient.del(result.keys);
      }
    } while (cursor !== '0');
  }

  return {
    async get(orgId, region) {
      if (!redisClient) return null;
      try {
        const raw = await redisClient.get(buildRulesCacheKey(orgId, region));
        return raw ? JSON.parse(raw) : null;
      } catch (err) {
        console.warn('Redis rules cache GET failed, falling back to DB:', err.message);
        return null;
      }
    },

    async set(orgId, region, effectiveRules) {
      if (!redisClient) return;
      try {
        await redisClient.set(
          buildRulesCacheKey(orgId, region),
          JSON.stringify(effectiveRules),
          { EX: ttlSeconds }
        );
      } catch (err) {
        console.warn('Redis rules cache SET failed:', err.message);
      }
    },

    async invalidate(scope, scopeId) {
      if (!redisClient) return;
      try {
        if (scope === 'ORG') {
          await scanAndDelete(`${RULES_KEY_PREFIX}:org:${encodeSegment(scopeId)}:*`);
        } else {
          // GLOBAL and REGION updates can affect multiple org/region combinations.
          await scanAndDelete(`${RULES_KEY_PREFIX}:*`);
        }
      } catch (err) {
        console.warn('Redis rules cache invalidation failed:', err.message);
      }
    },
  };
}

export function createBalanceCache(redisClient, ttlSeconds = 300) {
  return {
    async get(groupId) {
      if (!redisClient) return null;
      try {
        const raw = await redisClient.get(buildBalanceCacheKey(groupId));
        return raw ? JSON.parse(raw) : null;
      } catch (err) {
        console.warn('Redis balance cache GET failed, falling back to DB:', err.message);
        return null;
      }
    },

    async set(groupId, balanceData) {
      if (!redisClient) return;
      try {
        await redisClient.set(
          buildBalanceCacheKey(groupId),
          JSON.stringify(balanceData),
          { EX: ttlSeconds }
        );
      } catch (err) {
        console.warn('Redis balance cache SET failed:', err.message);
      }
    },

    async invalidate(groupId) {
      if (!redisClient) return;
      try {
        await redisClient.del(buildBalanceCacheKey(groupId));
      } catch (err) {
        console.warn('Redis balance cache invalidation failed:', err.message);
      }
    },
  };
}
