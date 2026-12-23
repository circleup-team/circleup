import express from 'express';
import { createBalancesRouter } from './balances/balancesRoutes.js';
import { createExpensesRouter } from './expenses/expensesRoutes.js';
import { HttpError } from './middleware/auth.js';
import { createRulesRouter } from './rules/rulesRoutes.js';
import { noGroupAccessCheck } from './security/groupAccess.js';

/**
 * @param {object} deps
 * @param {(req) => boolean} [deps.gatewayTrust] decides whether X-User-* headers came from APISIX;
 *        the server always passes one (security/gatewayTrust.js). Unit tests leave it out.
 * @param {object} [deps.groupAccess] Group Service membership check (security/groupAccess.js);
 *        defaults to no check for unit tests with fake services.
 */
export function createApp({
  rulesService,
  expensesService = null,
  balancesService = null,
  settlementsRouter = null,
  gatewayTrust = undefined,
  groupAccess = noGroupAccessCheck,
}) {
  const app = express();
  app.disable('x-powered-by');
  app.locals.gatewayTrust = gatewayTrust;
  app.use(express.json({ limit: '100kb' }));

  // Health endpoints (matches APISIX and Spring Actuator conventions).
  const healthHandler = (_req, res) => {
    res.json({ status: 'UP', service: 'expense-service' });
  };
  app.get('/health', healthHandler);
  app.get('/actuator/health', healthHandler);

  app.use(createRulesRouter(rulesService));
  if (expensesService) {
    app.use(createExpensesRouter(expensesService, groupAccess));
  }
  if (balancesService) {
    app.use(createBalancesRouter(balancesService, groupAccess));
  }

  if (settlementsRouter) app.use(settlementsRouter);

  // 404 handler in CircleUp ApiError format.
  app.use((req, res) => {
    res.status(404).json({
      timestamp: new Date().toISOString(),
      status: 404,
      error: 'Not Found',
      message: `No route for ${req.method} ${req.originalUrl}`,
      path: req.originalUrl,
    });
  });

  // Global error handler in CircleUp ApiError format.
  app.use((err, req, res, _next) => {
    if (err instanceof HttpError) {
      const payload = {
        timestamp: new Date().toISOString(),
        status: err.status,
        error: err.error,
        message: err.message,
        path: req.originalUrl,
      };
      if (err.fieldErrors && err.fieldErrors.length > 0) {
        payload.fieldErrors = err.fieldErrors;
      }
      res.status(err.status).json(payload);
      return;
    }

    if (err?.type === 'entity.parse.failed') {
      res.status(400).json({
        timestamp: new Date().toISOString(),
        status: 400,
        error: 'Bad Request',
        message: 'Malformed JSON body',
        path: req.originalUrl,
      });
      return;
    }

    console.error('Unhandled error:', err);
    res.status(500).json({
      timestamp: new Date().toISOString(),
      status: 500,
      error: 'Internal Server Error',
      message: 'An unexpected error occurred',
      path: req.originalUrl,
    });
  });

  return app;
}
