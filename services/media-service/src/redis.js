import { createClient } from 'redis';
import { config } from './config.js';

export const RULES_KEY_PREFIX = 'circleup:media:rules';
export const ALBUM_KEY_PREFIX = 'circleup:media:album';

function encodeSegment(value) {
  if (!value) return '_';
  return encodeURIComponent(value);
}

export function buildRulesCacheKey(orgId, region) {
  return `${RULES_KEY_PREFIX}:org:${encodeSegment(orgId)}:region:${encodeSegment(region)}`;
}

export function buildAlbumCacheKey(albumId) {
  return `${ALBUM_KEY_PREFIX}:${encodeSegment(albumId)}`;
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

export function createAlbumCache(redisClient, ttlSeconds = config.redis.albumTtlSeconds) {
  return {
    async get(albumId) {
      if (!redisClient) return null;
      try {
        const raw = await redisClient.get(buildAlbumCacheKey(albumId));
        return raw ? JSON.parse(raw) : null;
      } catch (err) {
        console.warn('Redis album cache GET failed, falling back to DB:', err.message);
        return null;
      }
    },

    async set(albumId, album) {
      if (!redisClient) return;
      try {
        await redisClient.set(buildAlbumCacheKey(albumId), JSON.stringify(album), { EX: ttlSeconds });
      } catch (err) {
        console.warn('Redis album cache SET failed:', err.message);
      }
    },

    async invalidate(albumId) {
      if (!redisClient) return;
      try {
        await redisClient.del(buildAlbumCacheKey(albumId));
      } catch (err) {
        console.warn('Redis album cache invalidation failed:', err.message);
      }
    },
  };
}
