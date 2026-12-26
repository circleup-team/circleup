import http from 'node:http';
import https from 'node:https';
import { createChatClient } from '../grpc/chatClient.js';
import { createGroupClient } from '../grpc/groupClient.js';
import { allowAllGatewayTrust, createApisixGatewayTrust } from './gatewayTrust.js';
import { createGroupAccess, noGroupAccessCheck } from './groupAccess.js';
import { loadServiceTls } from './tls.js';

/**
 * Builds what the server needs to talk to APISIX and the other services the same way the
 * Java services do:
 *  - HTTPS with the service certificate; X-User-* headers believed only from APISIX's cert
 *  - TLS material for the mTLS gRPC server (client certificate required)
 *  - an mTLS Group Service client for membership checks
 *  - an mTLS Chat Service client for cards and direct chats, unless both are switched off
 *
 * Without CIRCLEUP_CERTS_DIR the service refuses to start, unless CIRCLEUP_INSECURE_DEV=true
 * (laptop runs only: plain HTTP and gRPC, headers believed, no membership check).
 */
export function createSecurityRuntime(config, log = console) {
  const tls = loadServiceTls(config.serviceName, config.certsDir);
  if (!tls) {
    if (!config.insecureDev) {
      throw new Error(
        'CIRCLEUP_CERTS_DIR is not set. Point it at the C-01 certificates (infra/certs), '
          + 'or set CIRCLEUP_INSECURE_DEV=true for a local run without TLS.'
      );
    }
    log.warn(
      'CIRCLEUP_INSECURE_DEV=true: plain HTTP and gRPC, X-User-* headers are believed from any caller '
        + 'and group membership is NOT checked. Never use this in Docker or a shared environment.'
    );
    return {
      tls: null,
      gatewayTrust: allowAllGatewayTrust,
      groupAccess: noGroupAccessCheck,
      chatClient: null,
      groupClient: null,
      createHttpServer: (app) => http.createServer(app),
      close() {},
    };
  }

  const groupClient = createGroupClient({
    host: config.groupService.host,
    port: config.groupService.port,
    deadlineMs: config.groupService.deadlineMs,
    protoPath: config.groupProtoPath,
    tls,
  });

  const chatClient = config.expenseCardsEnabled || config.paymentCardsEnabled || config.directCardsEnabled
    ? createChatClient({ ...config.chatService, protoPath: config.chatProtoPath, tls })
    : null;

  return {
    tls,
    chatClient,
    groupClient,
    gatewayTrust: createApisixGatewayTrust(tls.caCertificate),
    groupAccess: createGroupAccess(groupClient, config.directCardsEnabled ? chatClient : null),
    // Every connection must present a certificate issued by the CircleUp CA: APISIX, and the
    // container health check (src/healthcheck.js) with the service's own certificate.
    // gatewayTrust then decides whether the X-User-* headers on it count.
    createHttpServer: (app) =>
      https.createServer(
        { key: tls.key, cert: tls.cert, ca: tls.ca, requestCert: true, rejectUnauthorized: true },
        app
      ),
    close() {
      groupClient.close();
      chatClient?.close();
    },
  };
}
