import { paymentHandlers } from './paymentHandlers.js';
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

export function createExpenseGrpcServer(rulesService, protoPath = config.protoPath, dependencies) {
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
    ...paymentHandlers(dependencies),
    HasUnsettledBalances: notImplemented,
    GetGroupBalanceSummary: notImplemented,
    CancelGroupExpenses: notImplemented,
  });

  return server;
}

/**
 * @param {{ ca: Buffer, key: Buffer, cert: Buffer } | null} [tls] with TLS material the server
 *        requires a client certificate issued by the CircleUp CA (mTLS, like MtlsServerConfig
 *        in the Java services). Without it, it listens in plaintext: unit tests and
 *        CIRCLEUP_INSECURE_DEV only.
 */
export function startGrpcServer(server, port = config.grpcPort, tls = null) {
  const credentials = tls
    ? grpc.ServerCredentials.createSsl(tls.ca, [{ private_key: tls.key, cert_chain: tls.cert }], true)
    : grpc.ServerCredentials.createInsecure();
  return new Promise((resolve, reject) => {
    server.bindAsync(
      `0.0.0.0:${port}`,
      credentials,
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
