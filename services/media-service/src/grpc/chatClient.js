import grpc from '@grpc/grpc-js';
import protoLoader from '@grpc/proto-loader';

/** Raised when Chat Service cannot answer (unreachable, deadline, TLS failure). */
export class ChatServiceUnavailableError extends Error {
  constructor(operation, cause) {
    super(`Chat Service ${operation} failed: ${cause?.details || cause?.message || cause}`);
    this.name = 'ChatServiceUnavailableError';
    this.cause = cause;
  }
}

/**
 * mTLS client of chat.proto, for who is in a direct chat. There is no plaintext fallback.
 *
 * @param {{ host: string, port: number, protoPath: string, deadlineMs: number,
 *           tls: { ca: Buffer, key: Buffer, cert: Buffer } }} options
 */
export function createChatClient({ host, port, protoPath, deadlineMs, tls }) {
  if (!tls) {
    throw new Error('createChatClient needs TLS material; Chat Service accepts only mTLS');
  }
  const definition = protoLoader.loadSync(protoPath, { keepCase: true, defaults: true });
  const { ChatService } = grpc.loadPackageDefinition(definition).circleup.chat.v1;
  const client = new ChatService(`${host}:${port}`, grpc.credentials.createSsl(tls.ca, tls.key, tls.cert));

  return {
    /**
     * @returns {Promise<boolean>} false also when there is no direct chat with this ID
     * @throws {ChatServiceUnavailableError} when Chat Service cannot answer
     */
    isDirectParticipant(conversationId, userId) {
      return new Promise((resolve, reject) => {
        client.IsDirectParticipant(
          { conversation_id: conversationId, user_id: userId },
          { deadline: new Date(Date.now() + deadlineMs) },
          (err, response) => {
            if (err) reject(new ChatServiceUnavailableError('IsDirectParticipant', err));
            else resolve(response?.participant === true);
          }
        );
      });
    },

    /**
     * The two people of a direct chat, and whether they can still write to each other.
     *
     * @returns {Promise<{ userIds: string[], canWrite: boolean }>} nobody when there is no direct chat with this ID
     * @throws {ChatServiceUnavailableError} when Chat Service cannot answer
     */
    directParticipants(conversationId, { orgId, region } = {}) {
      return new Promise((resolve, reject) => {
        client.GetDirectParticipants(
          { conversation_id: conversationId, org_id: orgId ?? '', region: region ?? '' },
          { deadline: new Date(Date.now() + deadlineMs) },
          (err, response) => {
            if (err) reject(new ChatServiceUnavailableError('GetDirectParticipants', err));
            else resolve({ userIds: response?.user_ids ?? [], canWrite: response?.can_write === true });
          }
        );
      });
    },

    close() {
      client.close();
    },
  };
}
