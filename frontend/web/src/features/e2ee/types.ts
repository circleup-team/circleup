export interface E2eeDeviceDto {
  deviceId: string;
  userId: string;
  label: string | null;
  signaturePublicKey: string;
  createdAt: string;
  lastSeenAt: string;
}

export interface ClaimedKeyPackageDto {
  keyPackageId: string;
  userId: string;
  deviceId: string;
  ciphersuite: number;
  keyPackageB64: string;
  signaturePublicKey: string;
}

export interface E2eeKeyBackupPayload {
  kdf: 'PBKDF2-SHA256';
  iterations: number;
  saltB64: string;
  ivB64: string;
  ciphertextB64: string;
}

export interface E2eeKeyBackupDto extends E2eeKeyBackupPayload {
  userId: string;
  version: number;
  updatedAt: string;
}

export interface GroupE2eeEventDto {
  id: string;
  groupId: string;
  seq: number;
  kind: 'WELCOME' | 'COMMIT';
  epoch: number;
  senderUserId: string;
  senderDeviceId: string;
  targetDeviceId: string | null;
  payloadB64: string;
  createdAt: string;
}

export interface EncryptedAttachmentMeta {
  attachmentId: string;
  kind: 'IMAGE' | 'FILE' | 'VOICE';
  originalFileName: string;
  originalContentType: string;
  originalSizeBytes: number;
  keyB64: string;
  ivB64: string;
  sha256B64: string;
  thumbIvB64?: string | null;
  durationMs?: number | null;
  viewOnce?: boolean;
}

export interface DecryptedMessagePayload {
  text?: string | null;
  replyToId?: string | null;
  attachment?: EncryptedAttachmentMeta | null;
  forwardedFromGroupId?: string | null;
}

export interface EncryptedEnvelope {
  e2eeVersion: 1;
  e2eeEpoch: number;
  e2eeCiphertext: string;
  e2eeSenderDeviceId: string;
}

export interface StoredDeviceRecord {
  deviceId: string;
  label: string;
  signaturePublicKeyB64: string;
  signaturePrivateKeyB64: string;
}

export interface StoredKeyPackageRecord {
  refB64: string;
  publicPackageB64: string;
  privatePackageB64: string;
}

export interface StoredGroupStateRecord {
  groupId: string;
  stateB64: string;
  lastSeq: number;
  epoch: number;
}

export interface E2eeBackupSnapshot {
  version: 1;
  userId: string;
  device: StoredDeviceRecord;
  pendingKeyPackages: Record<string, StoredKeyPackageRecord>;
  groupStates: Record<string, StoredGroupStateRecord>;
  decryptedCache: Record<string, DecryptedMessagePayload>;
}
