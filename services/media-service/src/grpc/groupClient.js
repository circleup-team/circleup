import grpc from '@grpc/grpc-js';
import protoLoader from '@grpc/proto-loader';

/** Raised when Group Service cannot answer (unreachable, deadline, TLS failure). */
export class GroupServiceUnavailableError extends Error {
  constructor(operation, cause) {
    super(`Group Service ${operation} failed: ${cause?.details || cause?.message || cause}`);
    this.name = 'GroupServiceUnavailableError';
    this.cause = cause;
  }
}

function loadGroupServiceClientConstructor(protoPath) {
  const packageDefinition = protoLoader.loadSync(protoPath, {
    keepCase: true,
    longs: Number,
    enums: String,
    defaults: true,
    oneofs: false,
  });
  return grpc.loadPackageDefinition(packageDefinition).circleup.group.GroupService;
}

/**
 * mTLS client of group.proto, the Node.js counterpart of the Java GroupServiceClient:
 * the server certificate must chain to the CircleUp CA and match `host`, and this service
 * presents its own certificate. There is no plaintext fallback.
 *
 * @param {{ host: string, port: number, protoPath: string, deadlineMs: number,
 *           tls: { ca: Buffer, key: Buffer, cert: Buffer } }} options
 */
export function createGroupClient({ host, port, protoPath, deadlineMs, tls }) {
  if (!tls) {
    throw new Error('createGroupClient needs TLS material; Group Service accepts only mTLS');
  }
  const GroupService = loadGroupServiceClientConstructor(protoPath);
  const client = new GroupService(
    `${host}:${port}`,
    grpc.credentials.createSsl(tls.ca, tls.key, tls.cert)
  );

  return {
    /**
     * @returns {Promise<string|null>} OWNER, ADMIN or MEMBER; null when the user is not a
     *          member or the group does not exist
     * @throws {GroupServiceUnavailableError} when Group Service cannot answer
     */
    memberRole(groupId, userId) {
      return new Promise((resolve, reject) => {
        client.IsMember(
          { group_id: groupId, user_id: userId },
          { deadline: new Date(Date.now() + deadlineMs) },
          (err, response) => {
            if (err) {
              if (err.code === grpc.status.NOT_FOUND) {
                resolve(null);
                return;
              }
              reject(new GroupServiceUnavailableError('IsMember', err));
              return;
            }
            if (!response?.is_member) {
              resolve(null);
              return;
            }
            resolve((response.role || 'MEMBER').trim().toUpperCase());
          }
        );
      });
    },

    /**
     * @returns {Promise<{ editInfoMode: string }|null>} null when the group does not exist
     * @throws {GroupServiceUnavailableError} when Group Service cannot answer
     */
    groupPermissions(groupId) {
      return new Promise((resolve, reject) => {
        if (typeof client.GetGroupPermissions !== 'function') {
          resolve(null);
          return;
        }
        client.GetGroupPermissions(
          { group_id: groupId },
          { deadline: new Date(Date.now() + deadlineMs) },
          (err, response) => {
            if (err) {
              if (err.code === grpc.status.NOT_FOUND) {
                resolve(null);
                return;
              }
              reject(new GroupServiceUnavailableError('GetGroupPermissions', err));
              return;
            }
            resolve({
              editInfoMode: (response?.edit_info_mode || 'OWNER_ONLY').trim().toUpperCase(),
            });
          }
        );
      });
    },

    close() {
      client.close();
    },
  };
}
