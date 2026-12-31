import {
  clientStateDecoder,
  clientStateEncoder,
  createApplicationMessage,
  createCommit,
  createGroup,
  decode,
  defaultCredentialTypes,
  defaultProposalTypes,
  encode,
  generateKeyPackage,
  generateKeyPackageWithKey,
  getCiphersuiteImpl,
  getGroupMembers,
  joinGroup,
  keyPackageDecoder,
  keyPackageEncoder,
  makeKeyPackageRef,
  mlsMessageDecoder,
  mlsMessageEncoder,
  nodeTypes,
  privateKeyPackageDecoder,
  privateKeyPackageEncoder,
  processKeyPackage,
  processMessage,
  protocolVersions,
  unsafeTestingAuthenticationService,
  wireformats,
  zeroOutUint8Array,
  type CiphersuiteImpl,
  type ClientState,
  type Credential,
  type MlsContext,
  type Proposal,
  type SignatureKeyPair,
} from 'ts-mls';
import { base64ToBytes, bytesToBase64, utf8Decode, utf8Encode } from './base64.ts';
import type { E2eeClient } from './e2eeClient.ts';
import type { E2eeStore } from './e2eeStore.ts';
import { decryptKeyBackup, encryptKeyBackup } from './keyBackup.ts';
import type {
  DecryptedMessagePayload,
  E2eeBackupSnapshot,
  E2eeDeviceDto,
  EncryptedEnvelope,
  GroupE2eeEventDto,
  StoredDeviceRecord,
  StoredGroupStateRecord,
  StoredKeyPackageRecord,
} from './types.ts';

export const MLS_CIPHERSUITE_NAME = 'MLS_128_DHKEMX25519_AES128GCM_SHA256_Ed25519' as const;
export const MLS_CIPHERSUITE_ID = 1;
const TARGET_KEY_PACKAGES = 15;

let cachedSuitePromise: Promise<CiphersuiteImpl> | null = null;
function getSuite(): Promise<CiphersuiteImpl> {
  if (!cachedSuitePromise) {
    cachedSuitePromise = getCiphersuiteImpl(MLS_CIPHERSUITE_NAME);
  }
  return cachedSuitePromise;
}

function makeIdentity(userId: string, deviceId: string): Credential {
  return {
    credentialType: defaultCredentialTypes.basic,
    identity: utf8Encode(`${userId}:${deviceId}`),
  };
}

function parseDeviceIdFromIdentity(identity: Uint8Array): string | null {
  const raw = utf8Decode(identity);
  const sep = raw.lastIndexOf(':');
  return sep >= 0 && sep + 1 < raw.length ? raw.slice(sep + 1) : null;
}

function memberDeviceIdsInState(state: ClientState): Map<string, number> {
  const map = new Map<string, number>();
  let leafIndex = 0;
  for (const node of state.ratchetTree) {
    if (node && node.nodeType === nodeTypes.leaf) {
      const cred = node.leaf.credential;
      if (cred.credentialType === defaultCredentialTypes.basic && 'identity' in cred) {
        const devId = parseDeviceIdFromIdentity(cred.identity);
        if (devId) map.set(devId, leafIndex);
      }
      leafIndex += 1;
    }
  }
  return map;
}

function browserLabel(): string {
  if (typeof navigator === 'undefined') return 'CircleUp client';
  const ua = navigator.userAgent;
  if (ua.includes('Edg/')) return 'Edge browser';
  if (ua.includes('Chrome/')) return 'Chrome browser';
  if (ua.includes('Firefox/')) return 'Firefox browser';
  if (ua.includes('Safari/')) return 'Safari browser';
  return 'Web browser';
}

export interface MlsEngine {
  ensureInitialized(): Promise<StoredDeviceRecord>;
  getDevice(): Promise<StoredDeviceRecord | null>;
  syncGroup(groupId: string): Promise<{ epoch: number; deviceCount: number }>;
  encryptPayload(groupId: string, payload: DecryptedMessagePayload): Promise<EncryptedEnvelope>;
  decryptPayload(groupId: string, messageId: string, ciphertextB64: string): Promise<DecryptedMessagePayload | null>;
  cacheOwnSentPayload(messageId: string, payload: DecryptedMessagePayload): Promise<void>;
  rotateGroupKey(groupId: string): Promise<number>;
  createBackup(passphrase: string): Promise<{ version: number; updatedAt: string }>;
  restoreBackup(passphrase: string): Promise<boolean>;
}

/** Coordinates RFC 9420 MLS group sessions, KeyPackages, encrypted payloads, and recovery backups. */
export function createMlsEngine({
  userId,
  client,
  store,
  deviceLabel = browserLabel(),
}: {
  userId: string;
  client: E2eeClient;
  store: E2eeStore;
  deviceLabel?: string;
}): MlsEngine {
  let initPromise: Promise<StoredDeviceRecord> | null = null;
  const groupLocks = new Map<string, Promise<unknown>>();

  async function withGroupLock<T>(groupId: string, fn: () => Promise<T>): Promise<T> {
    const prev = groupLocks.get(groupId) ?? Promise.resolve();
    let release!: () => void;
    const next = new Promise<void>((resolve) => {
      release = resolve;
    });
    groupLocks.set(groupId, prev.then(() => next));
    await prev;
    try {
      return await fn();
    } finally {
      release();
      if (groupLocks.get(groupId) === next) {
        groupLocks.delete(groupId);
      }
    }
  }

  async function context(): Promise<MlsContext> {
    const cipherSuite = await getSuite();
    return { cipherSuite, authService: unsafeTestingAuthenticationService };
  }

  async function makeAndUploadKeyPackages(device: StoredDeviceRecord, count: number): Promise<void> {
    if (count <= 0) return;
    const cipherSuite = await getSuite();
    const sigPair: SignatureKeyPair = {
      publicKey: base64ToBytes(device.signaturePublicKeyB64),
      signKey: base64ToBytes(device.signaturePrivateKeyB64),
    };
    const credential = makeIdentity(userId, device.deviceId);
    const records: StoredKeyPackageRecord[] = [];
    const encodedList: string[] = [];
    for (let i = 0; i < count; i += 1) {
      const generated = await generateKeyPackageWithKey({
        credential,
        cipherSuite,
        signatureKeyPair: sigPair,
      });
      const ref = await makeKeyPackageRef(generated.publicPackage, cipherSuite.hash);
      const publicPackageB64 = bytesToBase64(encode(keyPackageEncoder, generated.publicPackage));
      const privatePackageB64 = bytesToBase64(encode(privateKeyPackageEncoder, generated.privatePackage));
      records.push({ refB64: bytesToBase64(ref), publicPackageB64, privatePackageB64 });
      encodedList.push(
        bytesToBase64(
          encode(mlsMessageEncoder, {
            wireformat: wireformats.mls_key_package,
            version: protocolVersions.mls10,
            keyPackage: generated.publicPackage,
          }),
        ),
      );
    }
    await store.saveKeyPackages(userId, records);
    await client.uploadKeyPackages(device.deviceId, MLS_CIPHERSUITE_ID, encodedList);
  }

  async function doInit(): Promise<StoredDeviceRecord> {
    const cipherSuite = await getSuite();
    let device = await store.getDevice(userId);
    if (!device) {
      const deviceId = crypto.randomUUID();
      const seedKp = await generateKeyPackage({
        credential: makeIdentity(userId, deviceId),
        cipherSuite,
      });
      const signaturePublicKeyB64 = bytesToBase64(seedKp.publicPackage.leafNode.signaturePublicKey);
      const signaturePrivateKeyB64 = bytesToBase64(seedKp.privatePackage.signaturePrivateKey);
      device = { deviceId, label: deviceLabel, signaturePublicKeyB64, signaturePrivateKeyB64 };
      await store.saveDevice(userId, device);
      await client.registerDevice(device.deviceId, device.label, device.signaturePublicKeyB64);
      const ref = await makeKeyPackageRef(seedKp.publicPackage, cipherSuite.hash);
      await store.saveKeyPackages(userId, [
        {
          refB64: bytesToBase64(ref),
          publicPackageB64: bytesToBase64(encode(keyPackageEncoder, seedKp.publicPackage)),
          privatePackageB64: bytesToBase64(encode(privateKeyPackageEncoder, seedKp.privatePackage)),
        },
      ]);
      const encodedSeed = bytesToBase64(
        encode(mlsMessageEncoder, {
          wireformat: wireformats.mls_key_package,
          version: protocolVersions.mls10,
          keyPackage: seedKp.publicPackage,
        }),
      );
      await client.uploadKeyPackages(device.deviceId, MLS_CIPHERSUITE_ID, [encodedSeed]);
      await makeAndUploadKeyPackages(device, TARGET_KEY_PACKAGES - 1);
      return device;
    }

    await client.registerDevice(device.deviceId, device.label, device.signaturePublicKeyB64);
    const countRes = await client.getKeyPackageCount(device.deviceId);
    if (countRes.unclaimedCount < 5) {
      await makeAndUploadKeyPackages(device, TARGET_KEY_PACKAGES - countRes.unclaimedCount);
    }
    return device;
  }

  async function ensureInitialized(): Promise<StoredDeviceRecord> {
    if (!initPromise) {
      initPromise = doInit().catch((err) => {
        initPromise = null;
        throw err;
      });
    }
    return initPromise;
  }

  function decodeState(record: StoredGroupStateRecord | null): ClientState | null {
    if (!record) return null;
    return decode(clientStateDecoder, base64ToBytes(record.stateB64)) ?? null;
  }

  async function saveState(groupId: string, state: ClientState, lastSeq: number): Promise<StoredGroupStateRecord> {
    const record: StoredGroupStateRecord = {
      groupId,
      stateB64: bytesToBase64(encode(clientStateEncoder, state)),
      lastSeq,
      epoch: Number(state.groupContext.epoch),
    };
    await store.saveGroupState(userId, record);
    return record;
  }

  async function applyIncomingEvents(
    ctx: MlsContext,
    device: StoredDeviceRecord,
    events: readonly GroupE2eeEventDto[],
    currentState: ClientState | null,
    currentSeq: number,
  ): Promise<{ state: ClientState | null; lastSeq: number }> {
    let state = currentState;
    let lastSeq = currentSeq;

    for (const ev of events) {
      if (ev.seq <= lastSeq) continue;
      if (ev.kind === 'WELCOME' && ev.targetDeviceId === device.deviceId) {
        if (state && Number(state.groupContext.epoch) >= ev.epoch) {
          lastSeq = ev.seq;
          continue;
        }
        const decoded = decode(mlsMessageDecoder, base64ToBytes(ev.payloadB64));
        if (!decoded || decoded.wireformat !== wireformats.mls_welcome) {
          lastSeq = ev.seq;
          continue;
        }
        for (const secret of decoded.welcome.secrets) {
          const refB64 = bytesToBase64(secret.newMember);
          const storedKp = await store.getKeyPackage(userId, refB64);
          if (!storedKp) continue;
          const pubKp = decode(keyPackageDecoder, base64ToBytes(storedKp.publicPackageB64));
          const privKp = decode(privateKeyPackageDecoder, base64ToBytes(storedKp.privatePackageB64));
          if (!pubKp || !privKp) continue;
          state = await joinGroup({
            context: ctx,
            welcome: decoded.welcome,
            keyPackage: pubKp,
            privateKeys: privKp,
          });
          await store.deleteKeyPackage(userId, refB64);
          break;
        }
        lastSeq = ev.seq;
      } else if (ev.kind === 'COMMIT') {
        if (!state) {
          lastSeq = Math.max(lastSeq, ev.seq);
          continue;
        }
        if (Number(state.groupContext.epoch) >= ev.epoch) {
          lastSeq = ev.seq;
          continue;
        }
        if (ev.senderDeviceId === device.deviceId) {
          lastSeq = ev.seq;
          continue;
        }
        const decoded = decode(mlsMessageDecoder, base64ToBytes(ev.payloadB64));
        if (!decoded || (decoded.wireformat !== wireformats.mls_private_message && decoded.wireformat !== wireformats.mls_public_message)) {
          lastSeq = ev.seq;
          continue;
        }
        const result = await processMessage({
          context: ctx,
          state,
          message: decoded,
        });
        result.consumed.forEach(zeroOutUint8Array);
        state = result.newState;
        lastSeq = ev.seq;
      }
    }
    return { state, lastSeq };
  }

  async function syncGroupUnlocked(groupId: string, attempt = 0): Promise<{ state: ClientState; lastSeq: number }> {
    const device = await ensureInitialized();
    const ctx = await context();
    const saved = await store.getGroupState(userId, groupId);
    let state = decodeState(saved);
    let lastSeq = saved?.lastSeq ?? 0;

    const events = await client.getGroupEvents(groupId, device.deviceId, lastSeq);
    if (events.length > 0) {
      const applied = await applyIncomingEvents(ctx, device, events, state, lastSeq);
      state = applied.state;
      lastSeq = applied.lastSeq;
      if (state) {
        await saveState(groupId, state, lastSeq);
      }
    }

    const groupDevices = await client.listGroupDevices(groupId);
    const activeDeviceIds = new Set(groupDevices.map((d) => d.deviceId));

    if (!state) {
      const hasExistingCommit = events.some((e) => e.kind === 'COMMIT');
      if (hasExistingCommit) {
        throw new Error('This device does not yet hold the group encryption keys. Restore your recovery passphrase in Settings.');
      }
      const cipherSuite = ctx.cipherSuite;
      const sigPair: SignatureKeyPair = {
        publicKey: base64ToBytes(device.signaturePublicKeyB64),
        signKey: base64ToBytes(device.signaturePrivateKeyB64),
      };
      const ownKp = await generateKeyPackageWithKey({
        credential: makeIdentity(userId, device.deviceId),
        cipherSuite,
        signatureKeyPair: sigPair,
      });
      state = await createGroup({
        context: ctx,
        groupId: utf8Encode(groupId),
        keyPackage: ownKp.publicPackage,
        privateKeyPackage: ownKp.privatePackage,
      });
      lastSeq = 0;
    }

    const inTree = memberDeviceIdsInState(state);
    const toAddDevices: E2eeDeviceDto[] = groupDevices.filter((d) => !inTree.has(d.deviceId));
    const toRemoveLeaves: number[] = [];
    for (const [treeDevId, leafIndex] of inTree.entries()) {
      if (!activeDeviceIds.has(treeDevId) && treeDevId !== device.deviceId) {
        toRemoveLeaves.push(leafIndex);
      }
    }

    if (toAddDevices.length > 0 || toRemoveLeaves.length > 0) {
      const proposals: Proposal[] = [];
      const welcomeTargets: string[] = [];

      if (toAddDevices.length > 0) {
        const targetUsers = [...new Set(toAddDevices.map((d) => d.userId))];
        const claimed = await client.claimGroupKeyPackages(groupId, targetUsers);
        const claimedByDevice = new Map(claimed.map((c) => [c.deviceId, c]));
        for (const dev of toAddDevices) {
          const pkg = claimedByDevice.get(dev.deviceId);
          if (!pkg) continue;
          const decodedKp = decode(mlsMessageDecoder, base64ToBytes(pkg.keyPackageB64));
          if (!decodedKp || decodedKp.wireformat !== wireformats.mls_key_package) continue;
          proposals.push(await processKeyPackage({ context: ctx, state, keyPackage: decodedKp.keyPackage }));
          welcomeTargets.push(dev.deviceId);
        }
      }

      for (const leafIdx of toRemoveLeaves) {
        proposals.push({
          proposalType: defaultProposalTypes.remove,
          remove: { removed: leafIdx },
        });
      }

      if (proposals.length > 0) {
        const expectedCurrentEpoch = Number(state.groupContext.epoch);
        const commitResult = await createCommit({
          context: ctx,
          state,
          extraProposals: proposals,
          ratchetTreeExtension: true,
        });
        const commitPayloadB64 = bytesToBase64(encode(mlsMessageEncoder, commitResult.commit));
        const welcomePayloadB64 = commitResult.welcome
          ? bytesToBase64(encode(mlsMessageEncoder, commitResult.welcome))
          : null;
        try {
          const published = await client.publishCommit(groupId, {
            senderDeviceId: device.deviceId,
            expectedCurrentEpoch,
            epoch: Number(commitResult.newState.groupContext.epoch),
            commitPayloadB64,
            welcomes: welcomePayloadB64
              ? welcomeTargets.map((targetDeviceId) => ({ targetDeviceId, payloadB64: welcomePayloadB64 }))
              : [],
          });
          commitResult.consumed.forEach(zeroOutUint8Array);
          state = commitResult.newState;
          lastSeq = Math.max(
            lastSeq,
            published.commit.seq,
            ...published.welcomes.map((w) => w.seq),
          );
          await saveState(groupId, state, lastSeq);
        } catch (err) {
          const status = (err as { status?: number } | null)?.status;
          if (status === 409 && attempt < 2) {
            return syncGroupUnlocked(groupId, attempt + 1);
          }
          throw err;
        }
      } else {
        await saveState(groupId, state, lastSeq);
      }
    }

    return { state, lastSeq };
  }

  return {
    ensureInitialized,

    async getDevice() {
      return store.getDevice(userId);
    },

    async syncGroup(groupId) {
      return withGroupLock(groupId, async () => {
        const { state } = await syncGroupUnlocked(groupId);
        return { epoch: Number(state.groupContext.epoch), deviceCount: getGroupMembers(state).length };
      });
    },

    async encryptPayload(groupId, payload) {
      return withGroupLock(groupId, async () => {
        const device = await ensureInitialized();
        const ctx = await context();
        const { state, lastSeq } = await syncGroupUnlocked(groupId);
        const result = await createApplicationMessage({
          context: ctx,
          state,
          message: utf8Encode(JSON.stringify(payload)),
        });
        result.consumed.forEach(zeroOutUint8Array);
        await saveState(groupId, result.newState, lastSeq);
        return {
          e2eeVersion: 1,
          e2eeEpoch: Number(result.newState.groupContext.epoch),
          e2eeCiphertext: bytesToBase64(encode(mlsMessageEncoder, result.message)),
          e2eeSenderDeviceId: device.deviceId,
        };
      });
    },

    async decryptPayload(groupId, messageId, ciphertextB64) {
      const cached = await store.getDecryptedMessage(userId, messageId);
      if (cached) return cached;
      return withGroupLock(groupId, async () => {
        const recheck = await store.getDecryptedMessage(userId, messageId);
        if (recheck) return recheck;
        const device = await ensureInitialized();
        const ctx = await context();
        const saved = await store.getGroupState(userId, groupId);
        let state = decodeState(saved);
        let lastSeq = saved?.lastSeq ?? 0;
        const events = await client.getGroupEvents(groupId, device.deviceId, lastSeq);
        if (events.length > 0) {
          const applied = await applyIncomingEvents(ctx, device, events, state, lastSeq);
          state = applied.state;
          lastSeq = applied.lastSeq;
          if (state) await saveState(groupId, state, lastSeq);
        }
        if (!state) return null;
        const decoded = decode(mlsMessageDecoder, base64ToBytes(ciphertextB64));
        if (!decoded || (decoded.wireformat !== wireformats.mls_private_message && decoded.wireformat !== wireformats.mls_public_message)) {
          return null;
        }
        try {
          const result = await processMessage({ context: ctx, state, message: decoded });
          result.consumed.forEach(zeroOutUint8Array);
          await saveState(groupId, result.newState, lastSeq);
          if (result.kind !== 'applicationMessage') return null;
          const payload = JSON.parse(utf8Decode(result.message)) as DecryptedMessagePayload;
          await store.saveDecryptedMessage(userId, messageId, payload);
          return payload;
        } catch {
          return null;
        }
      });
    },

    async cacheOwnSentPayload(messageId, payload) {
      await store.saveDecryptedMessage(userId, messageId, payload);
    },

    async rotateGroupKey(groupId) {
      return withGroupLock(groupId, async () => {
        const device = await ensureInitialized();
        const ctx = await context();
        const { state, lastSeq } = await syncGroupUnlocked(groupId);
        const expectedCurrentEpoch = Number(state.groupContext.epoch);
        const commitResult = await createCommit({
          context: ctx,
          state,
          ratchetTreeExtension: true,
        });
        const published = await client.publishCommit(groupId, {
          senderDeviceId: device.deviceId,
          expectedCurrentEpoch,
          epoch: Number(commitResult.newState.groupContext.epoch),
          commitPayloadB64: bytesToBase64(encode(mlsMessageEncoder, commitResult.commit)),
          welcomes: [],
        });
        commitResult.consumed.forEach(zeroOutUint8Array);
        await saveState(groupId, commitResult.newState, Math.max(lastSeq, published.commit.seq));
        return Number(commitResult.newState.groupContext.epoch);
      });
    },

    async createBackup(passphrase) {
      await ensureInitialized();
      const snapshot = await store.exportSnapshot(userId);
      if (!snapshot) throw new Error('Encryption keys are not initialized yet');
      const encrypted = await encryptKeyBackup(passphrase, JSON.stringify(snapshot));
      const saved = await client.saveBackup(encrypted);
      return { version: saved.version, updatedAt: saved.updatedAt };
    },

    async restoreBackup(passphrase) {
      const backup = await client.getBackup();
      if (!backup) return false;
      const json = await decryptKeyBackup(passphrase, backup);
      const snapshot = JSON.parse(json) as E2eeBackupSnapshot;
      if (snapshot.version !== 1 || snapshot.userId !== userId || !snapshot.device) {
        throw new Error('Recovery backup does not match this account');
      }
      await store.importSnapshot(snapshot);
      initPromise = null;
      await ensureInitialized();
      return true;
    },
  };
}
