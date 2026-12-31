import { resolveChatApiRoot, type AuthorizedFetch } from '../chat/chatClient.ts';
import type {
  ClaimedKeyPackageDto,
  E2eeDeviceDto,
  E2eeKeyBackupDto,
  E2eeKeyBackupPayload,
  GroupE2eeEventDto,
} from './types.ts';

async function parseJson<T>(response: Response, fallback: string): Promise<T> {
  if (response.ok) return (await response.json()) as T;
  let message = fallback;
  try {
    const body = (await response.json()) as { message?: string };
    if (body?.message) message = body.message;
  } catch {
    // Keep fallback.
  }
  const error = new Error(message) as Error & { status?: number };
  error.status = response.status;
  throw error;
}

export interface E2eeClient {
  registerDevice(deviceId: string | undefined, label: string, signaturePublicKey: string): Promise<E2eeDeviceDto>;
  listMyDevices(): Promise<E2eeDeviceDto[]>;
  listUserDevices(userId: string): Promise<E2eeDeviceDto[]>;
  revokeDevice(deviceId: string): Promise<void>;
  uploadKeyPackages(deviceId: string, ciphersuite: number, keyPackagesB64: string[]): Promise<{ deviceId: string; unclaimedCount: number }>;
  getKeyPackageCount(deviceId: string): Promise<{ deviceId: string; unclaimedCount: number }>;
  saveBackup(backup: E2eeKeyBackupPayload): Promise<E2eeKeyBackupDto>;
  getBackup(): Promise<E2eeKeyBackupDto | null>;
  listGroupDevices(groupId: string): Promise<E2eeDeviceDto[]>;
  claimGroupKeyPackages(groupId: string, userIds?: string[]): Promise<ClaimedKeyPackageDto[]>;
  publishCommit(
    groupId: string,
    payload: {
      senderDeviceId: string;
      expectedCurrentEpoch?: number;
      epoch: number;
      commitPayloadB64: string;
      welcomes: { targetDeviceId: string; payloadB64: string }[];
    },
  ): Promise<{ commit: GroupE2eeEventDto; welcomes: GroupE2eeEventDto[] }>;
  getGroupEvents(groupId: string, deviceId: string, afterSeq: number): Promise<GroupE2eeEventDto[]>;
}

export function createE2eeClient(authorizedFetch: AuthorizedFetch, apiBaseUrl: string): E2eeClient {
  const root = resolveChatApiRoot(apiBaseUrl);
  return {
    async registerDevice(deviceId, label, signaturePublicKey) {
      return parseJson(
        await authorizedFetch(`${root}/e2ee/devices`, {
          method: 'POST',
          body: JSON.stringify({ deviceId, label, signaturePublicKey }),
        }),
        'Unable to register encryption device.',
      );
    },
    async listMyDevices() {
      return parseJson(await authorizedFetch(`${root}/e2ee/devices/me`), 'Unable to load devices.');
    },
    async listUserDevices(userId) {
      return parseJson(
        await authorizedFetch(`${root}/e2ee/users/${encodeURIComponent(userId)}/devices`),
        'Unable to load contact encryption keys.',
      );
    },
    async revokeDevice(deviceId) {
      const response = await authorizedFetch(`${root}/e2ee/devices/${encodeURIComponent(deviceId)}`, {
        method: 'DELETE',
      });
      if (!response.ok) await parseJson(response, 'Unable to revoke device.');
    },
    async uploadKeyPackages(deviceId, ciphersuite, keyPackagesB64) {
      return parseJson(
        await authorizedFetch(`${root}/e2ee/devices/${encodeURIComponent(deviceId)}/key-packages`, {
          method: 'POST',
          body: JSON.stringify({ ciphersuite, keyPackagesB64 }),
        }),
        'Unable to upload encryption key packages.',
      );
    },
    async getKeyPackageCount(deviceId) {
      return parseJson(
        await authorizedFetch(`${root}/e2ee/devices/${encodeURIComponent(deviceId)}/key-packages/count`),
        'Unable to check key package count.',
      );
    },
    async saveBackup(backup) {
      return parseJson(
        await authorizedFetch(`${root}/e2ee/backup`, {
          method: 'PUT',
          body: JSON.stringify(backup),
        }),
        'Unable to save recovery backup.',
      );
    },
    async getBackup() {
      const response = await authorizedFetch(`${root}/e2ee/backup`);
      if (response.status === 404) return null;
      return parseJson(response, 'Unable to fetch recovery backup.');
    },
    async listGroupDevices(groupId) {
      return parseJson(
        await authorizedFetch(`${root}/groups/${encodeURIComponent(groupId)}/e2ee/devices`),
        'Unable to load group encryption devices.',
      );
    },
    async claimGroupKeyPackages(groupId, userIds) {
      return parseJson(
        await authorizedFetch(`${root}/groups/${encodeURIComponent(groupId)}/e2ee/key-packages/claim`, {
          method: 'POST',
          body: JSON.stringify(userIds && userIds.length > 0 ? { userIds } : {}),
        }),
        'Unable to claim member encryption keys.',
      );
    },
    async publishCommit(groupId, payload) {
      return parseJson(
        await authorizedFetch(`${root}/groups/${encodeURIComponent(groupId)}/e2ee/commits`, {
          method: 'POST',
          body: JSON.stringify(payload),
        }),
        'Unable to publish encryption epoch update.',
      );
    },
    async getGroupEvents(groupId, deviceId, afterSeq) {
      const params = new URLSearchParams({ afterSeq: String(afterSeq), deviceId });
      return parseJson(
        await authorizedFetch(`${root}/groups/${encodeURIComponent(groupId)}/e2ee/events?${params.toString()}`),
        'Unable to sync encryption state.',
      );
    },
  };
}
