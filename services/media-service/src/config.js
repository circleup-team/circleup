import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const serviceRoot = path.resolve(__dirname, '..');

function parsePositiveInt(value, fallback) {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export const config = {
  serviceName: 'media-service',
  port: parsePositiveInt(process.env.PORT, 8083),
  grpcPort: parsePositiveInt(process.env.GRPC_PORT, 9083),
  database: {
    connectionString: process.env.DATABASE_URL || undefined,
    host: process.env.MEDIA_DB_HOST || 'localhost',
    port: parsePositiveInt(process.env.MEDIA_DB_PORT, 5432),
    database: process.env.MEDIA_DB_NAME || 'media_db',
    user: process.env.MEDIA_DB_USER || 'media_user',
    password: process.env.MEDIA_DB_PASSWORD || '',
  },
  redis: {
    url:
      process.env.REDIS_URL ||
      `redis://${process.env.REDIS_HOST || 'localhost'}:${parsePositiveInt(process.env.REDIS_PORT, 6379)}`,
    rulesTtlSeconds: parsePositiveInt(process.env.MEDIA_RULES_CACHE_TTL_SECONDS, 900),
  },
  migrationsDir: path.join(serviceRoot, 'migrations'),
  protoPath: path.resolve(serviceRoot, '../../proto/src/main/proto/media.proto'),
};
