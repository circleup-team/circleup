import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const serviceRoot = path.resolve(__dirname, '..');

function parsePositiveInt(value, fallback) {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export const config = {
  serviceName: 'expense-service',
  port: parsePositiveInt(process.env.PORT, 8086),
  grpcPort: parsePositiveInt(process.env.GRPC_PORT, 9086),
  database: {
    connectionString: process.env.DATABASE_URL || undefined,
    host: process.env.EXPENSE_DB_HOST || 'localhost',
    port: parsePositiveInt(process.env.EXPENSE_DB_PORT, 5432),
    database: process.env.EXPENSE_DB_NAME || 'expense_db',
    user: process.env.EXPENSE_DB_USER || 'expense_user',
    password: process.env.EXPENSE_DB_PASSWORD || '',
  },
  redis: {
    url:
      process.env.REDIS_URL ||
      `redis://${process.env.REDIS_HOST || 'localhost'}:${parsePositiveInt(process.env.REDIS_PORT, 6379)}`,
    rulesTtlSeconds: parsePositiveInt(process.env.EXPENSE_RULES_CACHE_TTL_SECONDS, 900),
  },
  // C-01 certificates: HTTPS for APISIX, mTLS gRPC server and Group Service client.
  certsDir: process.env.CIRCLEUP_CERTS_DIR || '',
  // Only for running on a laptop without certificates: plain HTTP, plaintext gRPC, X-User-*
  // headers believed from anyone and no group membership check. Never set it in Docker.
  insecureDev: process.env.CIRCLEUP_INSECURE_DEV === 'true',
  groupService: {
    host: process.env.GROUP_GRPC_HOST || 'group-service',
    port: parsePositiveInt(process.env.GROUP_GRPC_PORT, 9087),
    deadlineMs: parsePositiveInt(process.env.GROUP_GRPC_DEADLINE_MS, 3000),
  },
  // config/feature-flags.env; on when unset.
  expenseCardsEnabled: process.env.FEATURE_EXPENSE_CARDS !== 'false',
  paymentCardsEnabled: process.env.FEATURE_PAYMENT_CARDS !== 'false',
  splitRequestsEnabled: process.env.FEATURE_SPLIT_REQUESTS !== 'false',
  directCardsEnabled: process.env.FEATURE_DIRECT_CARDS !== 'false',
  chatService: {
    host: process.env.CHAT_GRPC_HOST || 'chat-service',
    port: parsePositiveInt(process.env.CHAT_GRPC_PORT, 9088),
    deadlineMs: parsePositiveInt(process.env.CHAT_GRPC_DEADLINE_MS, 3000),
  },
  migrationsDir: path.join(serviceRoot, 'migrations'),
  protoPath: path.resolve(serviceRoot, '../../proto/src/main/proto/expense.proto'),
  groupProtoPath: path.resolve(serviceRoot, '../../proto/src/main/proto/group.proto'),
  chatProtoPath: path.resolve(serviceRoot, '../../proto/src/main/proto/chat.proto'),
};
