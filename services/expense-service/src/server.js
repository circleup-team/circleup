import { createApp } from './app.js';
import { createBalancesService } from './balances/balancesService.js';
import { createSettlementsRouter } from './balances/settlementsRoutes.js';
import { config } from './config.js';
import { createPool } from './db.js';
import { createExpenseChatCards, noExpenseCards } from './expenses/expenseChatCards.js';
import { createExpenseReminders, noReminders } from './expenses/expenseReminders.js';
import { createExpensesService } from './expenses/expensesService.js';
import { createExpenseGrpcServer, startGrpcServer } from './grpc/expenseGrpcServer.js';
import { runMigrations } from './migrate.js';
import { connectRedis, createBalanceCache, createRulesCache } from './redis.js';
import { createRulesService } from './rules/rulesService.js';
import { createSecurityRuntime } from './security/runtime.js';

async function main() {
  const security = createSecurityRuntime(config);
  const pool = createPool();
  const executed = await runMigrations(pool);
  console.log(
    executed.length > 0
      ? `Applied migrations: ${executed.join(', ')}`
      : 'Database schema is up to date.'
  );

  let redisClient = null;
  try {
    redisClient = await connectRedis();
    console.log(`Connected to Redis at ${config.redis.url}`);
  } catch (err) {
    console.warn(`Redis unavailable at startup (${err.message}); continuing without cache.`);
  }

  const cache = createRulesCache(redisClient);
  const balanceCache = createBalanceCache(redisClient);
  const rulesService = createRulesService({ pool, cache });
  const chatCards = security.chatClient
    ? createExpenseChatCards(security.chatClient, {
        expenses: config.expenseCardsEnabled, payments: config.paymentCardsEnabled,
      })
    : noExpenseCards;
  const expensesService = createExpensesService({
    pool, rulesService, balanceCache, chatCards,
    reminders: config.splitRequestsEnabled && security.groupClient
      ? createExpenseReminders(security.groupClient)
      : noReminders,
  });
  const balancesService = createBalancesService({ pool, balanceCache });

  const app = createApp({
    rulesService,
    expensesService,
    balancesService,
    settlementsRouter: createSettlementsRouter({
      pool, redisClient, balanceCache, groupAccess: security.groupAccess, chatCards,
    }),
    gatewayTrust: security.gatewayTrust,
    groupAccess: security.groupAccess,
  });
  const httpServer = security.createHttpServer(app);
  httpServer.listen(config.port, () => {
    console.log(`expense-service ${security.tls ? 'HTTPS' : 'HTTP'} listening on port ${config.port}`);
  });

  const grpcServer = createExpenseGrpcServer(rulesService, config.protoPath, {
    pool, balanceCache, redisClient, groupAccess: security.groupAccess, chatCards,
  });
  const grpcPort = await startGrpcServer(grpcServer, config.grpcPort, security.tls);
  console.log(`expense-service gRPC (${security.tls ? 'mTLS' : 'plaintext'}) listening on port ${grpcPort}`);

  const shutdown = async () => {
    console.log('Shutting down expense-service...');
    grpcServer.tryShutdown(() => {});
    httpServer.close();
    security.close();
    if (redisClient?.isOpen) {
      await redisClient.quit();
    }
    await pool.end();
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error('Failed to start expense-service:', err);
  process.exit(1);
});
