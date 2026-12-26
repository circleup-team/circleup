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

function loadChatServiceClientConstructor(protoPath) {
  const packageDefinition = protoLoader.loadSync(protoPath, {
    keepCase: true,
    longs: Number,
    enums: String,
    defaults: true,
    oneofs: false,
  });
  return grpc.loadPackageDefinition(packageDefinition).circleup.chat.v1.ChatService;
}

/**
 * mTLS client of chat.proto, for cards in a chat and the people of a direct one. There is no plaintext fallback.
 *
 * @param {{ host: string, port: number, protoPath: string, deadlineMs: number,
 *           tls: { ca: Buffer, key: Buffer, cert: Buffer } }} options
 */
export function createChatClient({ host, port, protoPath, deadlineMs, tls }) {
  if (!tls) {
    throw new Error('createChatClient needs TLS material; Chat Service accepts only mTLS');
  }
  const ChatService = loadChatServiceClientConstructor(protoPath);
  const client = new ChatService(`${host}:${port}`, grpc.credentials.createSsl(tls.ca, tls.key, tls.cert));

  return {
    /**
     * Safe to repeat: Chat Service keeps one card per type, referenceId and conversation.
     *
     * @param {{ conversationId: string, type: string, referenceId: string, preview: string,
     *           sender: { userId: string, orgId?: string|null, region?: string|null } }} card
     * @returns {Promise<{ messageId: string, created: boolean }>}
     */
    postCard({ conversationId, type, referenceId, preview, sender }) {
      return new Promise((resolve, reject) => {
        client.PostCardMessage(
          {
            conversation_id: conversationId,
            type,
            reference_id: referenceId,
            preview,
            sender_id: sender.userId,
            sender_org_id: sender.orgId ?? '',
            sender_region: sender.region ?? '',
          },
          { deadline: new Date(Date.now() + deadlineMs) },
          (err, response) => {
            if (err) reject(err);
            else resolve({ messageId: response.message_id, created: response.created });
          }
        );
      });
    },

    /**
     * Has the open chats of a conversation load their cards of this type again.
     *
     * @param {{ conversationId: string, type: string }} cards
     */
    cardsChanged({ conversationId, type }) {
      return new Promise((resolve, reject) => {
        client.CardsChanged(
          { conversation_id: conversationId, type },
          { deadline: new Date(Date.now() + deadlineMs) },
          (err) => (err ? reject(err) : resolve())
        );
      });
    },

    /**
     * The two people of a direct chat.
     *
     * @param {string} conversationId
     * @param {{ orgId?: string|null, region?: string|null }} user the acting user, for the chat rules
     * @returns {Promise<{ userIds: string[], canWrite: boolean }>} no userIds when there is no direct
     *          chat with this ID; canWrite is false when one blocked the other or direct messages are off
     * @throws {ChatServiceUnavailableError} when Chat Service cannot answer
     */
    directParticipants(conversationId, user) {
      return new Promise((resolve, reject) => {
        client.GetDirectParticipants(
          { conversation_id: conversationId, org_id: user.orgId ?? '', region: user.region ?? '' },
          { deadline: new Date(Date.now() + deadlineMs) },
          (err, response) => {
            if (err) reject(new ChatServiceUnavailableError('GetDirectParticipants', err));
            else resolve({ userIds: response.user_ids, canWrite: response.can_write });
          }
        );
      });
    },

    close() {
      client.close();
    },
  };
}
