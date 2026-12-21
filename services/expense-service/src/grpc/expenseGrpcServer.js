import grpc from '@grpc/grpc-js';
import protoLoader from '@grpc/proto-loader';
import { config } from '../config.js';

export function loadExpenseServiceDefinition(protoPath = config.protoPath) {
  const packageDefinition = protoLoader.loadSync(protoPath, {
    keepCase: true,
    longs: Number,
    enums: String,
    defaults: true,
    oneofs: false,
  });
  return grpc.loadPackageDefinition(packageDefinition).circleup.expense.v1.ExpenseService.service;
}

export function createExpenseGrpcServer(rulesService, protoPath = config.protoPath) {
  const serviceDef = loadExpenseServiceDefinition(protoPath);
  const server = new grpc.Server();

  const notImplemented = (_call, callback) => {
    callback({
      code: grpc.status.UNIMPLEMENTED,
      message: 'Not implemented yet (planned for B-10+)',
    });
  };

  server.addService(serviceDef, {
    async GetRules(call, callback) {
      try {
        const effective = await rulesService.getEffectiveRules(
          call.request?.org_id || null,
          call.request?.region || null
        );
        callback(null, {
          expenses_enabled: effective.expensesEnabled,
          max_expense_amount_cents: effective.maxExpenseAmountCents,
          max_participants_per_expense: effective.maxParticipantsPerExpense,
        });
      } catch (_err) {
        callback({
          code: grpc.status.INTERNAL,
          message: 'Failed to resolve expense rules',
        });
      }
    },
    HasUnsettledBalances: notImplemented,
    GetGroupBalanceSummary: notImplemented,
    CancelGroupExpenses: notImplemented,
  });

  return server;
}

export function startGrpcServer(server, port = config.grpcPort) {
  return new Promise((resolve, reject) => {
    server.bindAsync(
      `0.0.0.0:${port}`,
      grpc.ServerCredentials.createInsecure(),
      (err, boundPort) => {
        if (err) {
          reject(err);
          return;
        }
        resolve(boundPort);
      }
    );
  });
}
