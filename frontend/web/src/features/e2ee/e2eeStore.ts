import type {
  DecryptedMessagePayload,
  E2eeBackupSnapshot,
  StoredDeviceRecord,
  StoredGroupStateRecord,
  StoredKeyPackageRecord,
} from './types.ts';

export interface E2eeStore {
  getDevice(userId: string): Promise<StoredDeviceRecord | null>;
  saveDevice(userId: string, device: StoredDeviceRecord): Promise<void>;
  getKeyPackage(userId: string, refB64: string): Promise<StoredKeyPackageRecord | null>;
  saveKeyPackages(userId: string, packages: readonly StoredKeyPackageRecord[]): Promise<void>;
  deleteKeyPackage(userId: string, refB64: string): Promise<void>;
  getGroupState(userId: string, groupId: string): Promise<StoredGroupStateRecord | null>;
  saveGroupState(userId: string, record: StoredGroupStateRecord): Promise<void>;
  getDecryptedMessage(userId: string, messageId: string): Promise<DecryptedMessagePayload | null>;
  saveDecryptedMessage(userId: string, messageId: string, payload: DecryptedMessagePayload): Promise<void>;
  exportSnapshot(userId: string): Promise<E2eeBackupSnapshot | null>;
  importSnapshot(snapshot: E2eeBackupSnapshot): Promise<void>;
  clearUser(userId: string): Promise<void>;
}

const DB_NAME = 'circleup-e2ee-v1';
const STORE_NAME = 'users';

interface UserVault {
  device: StoredDeviceRecord | null;
  pendingKeyPackages: Record<string, StoredKeyPackageRecord>;
  groupStates: Record<string, StoredGroupStateRecord>;
  decryptedCache: Record<string, DecryptedMessagePayload>;
}

function emptyVault(): UserVault {
  return { device: null, pendingKeyPackages: {}, groupStates: {}, decryptedCache: {} };
}

function hasIndexedDb(): boolean {
  return typeof indexedDB !== 'undefined' && indexedDB !== null;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE_NAME)) {
        req.result.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Unable to open IndexedDB'));
  });
}

/** Persistent per-user E2EE vault backed by IndexedDB (in-memory fallback for SSR/tests). */
export function createE2eeStore(): E2eeStore {
  const memory = new Map<string, UserVault>();

  async function readVault(userId: string): Promise<UserVault> {
    if (!hasIndexedDb()) {
      return structuredClone(memory.get(userId) ?? emptyVault());
    }
    const db = await openDb();
    try {
      return await new Promise<UserVault>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const req = tx.objectStore(STORE_NAME).get(userId);
        req.onsuccess = () => resolve((req.result as UserVault | undefined) ?? emptyVault());
        req.onerror = () => reject(req.error ?? new Error('Failed reading E2EE vault'));
      });
    } finally {
      db.close();
    }
  }

  async function writeVault(userId: string, vault: UserVault): Promise<void> {
    if (!hasIndexedDb()) {
      memory.set(userId, structuredClone(vault));
      return;
    }
    const db = await openDb();
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).put(vault, userId);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error ?? new Error('Failed saving E2EE vault'));
      });
    } finally {
      db.close();
    }
  }

  return {
    async getDevice(userId) {
      return (await readVault(userId)).device;
    },
    async saveDevice(userId, device) {
      const vault = await readVault(userId);
      vault.device = device;
      await writeVault(userId, vault);
    },
    async getKeyPackage(userId, refB64) {
      return (await readVault(userId)).pendingKeyPackages[refB64] ?? null;
    },
    async saveKeyPackages(userId, packages) {
      const vault = await readVault(userId);
      for (const pkg of packages) {
        vault.pendingKeyPackages[pkg.refB64] = pkg;
      }
      await writeVault(userId, vault);
    },
    async deleteKeyPackage(userId, refB64) {
      const vault = await readVault(userId);
      delete vault.pendingKeyPackages[refB64];
      await writeVault(userId, vault);
    },
    async getGroupState(userId, groupId) {
      return (await readVault(userId)).groupStates[groupId] ?? null;
    },
    async saveGroupState(userId, record) {
      const vault = await readVault(userId);
      vault.groupStates[record.groupId] = record;
      await writeVault(userId, vault);
    },
    async getDecryptedMessage(userId, messageId) {
      return (await readVault(userId)).decryptedCache[messageId] ?? null;
    },
    async saveDecryptedMessage(userId, messageId, payload) {
      const vault = await readVault(userId);
      vault.decryptedCache[messageId] = payload;
      await writeVault(userId, vault);
    },
    async exportSnapshot(userId) {
      const vault = await readVault(userId);
      if (!vault.device) return null;
      return {
        version: 1,
        userId,
        device: vault.device,
        pendingKeyPackages: vault.pendingKeyPackages,
        groupStates: vault.groupStates,
        decryptedCache: vault.decryptedCache,
      };
    },
    async importSnapshot(snapshot) {
      await writeVault(snapshot.userId, {
        device: snapshot.device,
        pendingKeyPackages: snapshot.pendingKeyPackages ?? {},
        groupStates: snapshot.groupStates ?? {},
        decryptedCache: snapshot.decryptedCache ?? {},
      });
    },
    async clearUser(userId) {
      memory.delete(userId);
      if (!hasIndexedDb()) return;
      const db = await openDb();
      try {
        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction(STORE_NAME, 'readwrite');
          tx.objectStore(STORE_NAME).delete(userId);
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error ?? new Error('Failed clearing E2EE vault'));
        });
      } finally {
        db.close();
      }
    },
  };
}
