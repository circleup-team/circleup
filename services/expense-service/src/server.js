import http from 'node:http';
import { createApp } from './app.js';
import { createBalancesService } from './balances/balancesService.js';
import { config } from './config.js';
import { createPool } from './db.js';
import { createExpensesService } from './expenses/expensesService.js';
import { createExpenseGrpcServer, startGrpcServer } from './grpc/expenseGrpcServer.js';
import { runMigrations } from './migrate.js';
import { connectRedis, createBalanceCache, createRulesCache } from './redis.js';
import { createRulesService } from './rules/rulesService.js';

async function main() {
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
  const expensesService = createExpensesService({ pool, rulesService, balanceCache });
  const balancesService = createBalancesService({ pool, balanceCache });

  const app = createApp({ rulesService, expensesService, balancesService });
  const httpServer = http.createServer(app);
  httpServer.listen(config.port, () => {
    console.log(`expense-service HTTP listening on port ${config.port}`);
  });

  const grpcServer = createExpenseGrpcServer(rulesService);
  const grpcPort = await startGrpcServer(grpcServer, config.grpcPort);
  console.log(`expense-service gRPC listening on port ${grpcPort}`);

  const shutdown = async () => {
    console.log('Shutting down expense-service...');
    grpcServer.tryShutdown(() => {});
    httpServer.close();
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
