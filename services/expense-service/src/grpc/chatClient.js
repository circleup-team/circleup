import grpc from '@grpc/grpc-js';
import protoLoader from '@grpc/proto-loader';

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
 * mTLS client of chat.proto, for posting cards into a group's chat. There is no plaintext fallback.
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

    close() {
      client.close();
    },
  };
}
