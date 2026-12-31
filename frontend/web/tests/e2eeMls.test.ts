import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer, type ViteDevServer } from 'vite';
import {
  computeSafetyNumber,
  decryptKeyBackup,
  encryptKeyBackup,
} from '../src/features/e2ee/keyBackup.ts';
import {
  decryptMediaBytes,
  encryptMediaBytes,
  encryptThumbnailBytes,
} from '../src/features/e2ee/cryptoMedia.ts';
import { createE2eeStore } from '../src/features/e2ee/e2eeStore.ts';
import { createMlsEngine } from '../src/features/e2ee/mlsEngine.ts';
import type { E2eeClient } from '../src/features/e2ee/e2eeClient.ts';
import type {
  ClaimedKeyPackageDto,
  E2eeDeviceDto,
  E2eeKeyBackupDto,
  GroupE2eeEventDto,
} from '../src/features/e2ee/types.ts';

let vite: ViteDevServer;
test.before(async () => {
  vite = await createServer({
    server: { middlewareMode: true, hmr: false },
    appType: 'custom',
    optimizeDeps: { noDiscovery: true },
  });
});
test.after(async () => {
  await vite.close();
});

function createFakeServer(groupMembers: Map<string, string[]>) {
  const devices = new Map<string, E2eeDeviceDto>();
  const keyPackages: {
    id: string;
    userId: string;
    deviceId: string;
    ciphersuite: number;
    keyPackageB64: string;
    claimed: boolean;
  }[] = [];
  const backups = new Map<string, E2eeKeyBackupDto>();
  const events: GroupE2eeEventDto[] = [];
  let seq = 0;

  function clientFor(userId: string): E2eeClient {
    return {
      async registerDevice(deviceId, label, signaturePublicKey) {
        const id = deviceId ?? crypto.randomUUID();
        const now = new Date().toISOString();
        const dto: E2eeDeviceDto = { deviceId: id, userId, label, signaturePublicKey, createdAt: now, lastSeenAt: now };
        devices.set(id, dto);
        return dto;
      },
      async listMyDevices() {
        return [...devices.values()].filter((d) => d.userId === userId);
      },
      async listUserDevices(targetUserId) {
        return [...devices.values()].filter((d) => d.userId === targetUserId);
      },
      async revokeDevice(deviceId) {
        devices.delete(deviceId);
      },
      async uploadKeyPackages(deviceId, ciphersuite, keyPackagesB64) {
        for (const kp of keyPackagesB64) {
          keyPackages.push({ id: crypto.randomUUID(), userId, deviceId, ciphersuite, keyPackageB64: kp, claimed: false });
        }
        return {
          deviceId,
          unclaimedCount: keyPackages.filter((k) => k.deviceId === deviceId && !k.claimed).length,
        };
      },
      async getKeyPackageCount(deviceId) {
        return {
          deviceId,
          unclaimedCount: keyPackages.filter((k) => k.deviceId === deviceId && !k.claimed).length,
        };
      },
      async saveBackup(backup) {
        const prev = backups.get(userId);
        const saved: E2eeKeyBackupDto = {
          ...backup,
          userId,
          version: (prev?.version ?? 0) + 1,
          updatedAt: new Date().toISOString(),
        };
        backups.set(userId, saved);
        return saved;
      },
      async getBackup() {
        return backups.get(userId) ?? null;
      },
      async listGroupDevices(groupId) {
        const members = new Set(groupMembers.get(groupId) ?? []);
        return [...devices.values()].filter((d) => members.has(d.userId));
      },
      async claimGroupKeyPackages(groupId, userIds) {
        const allowed = new Set(groupMembers.get(groupId) ?? []);
        const wanted = new Set(userIds && userIds.length > 0 ? userIds.filter((u) => allowed.has(u)) : [...allowed]);
        const targetDevices = [...devices.values()].filter((d) => wanted.has(d.userId));
        const out: ClaimedKeyPackageDto[] = [];
        for (const dev of targetDevices) {
          const next = keyPackages.find((k) => k.deviceId === dev.deviceId && !k.claimed);
          if (next) {
            next.claimed = true;
            out.push({
              keyPackageId: next.id,
              userId: dev.userId,
              deviceId: dev.deviceId,
              ciphersuite: next.ciphersuite,
              keyPackageB64: next.keyPackageB64,
              signaturePublicKey: dev.signaturePublicKey,
            });
          }
        }
        return out;
      },
      async publishCommit(groupId, payload) {
        const existingEpoch = Math.max(0, ...events.filter((e) => e.groupId === groupId && e.kind === 'COMMIT').map((e) => e.epoch));
        if (payload.expectedCurrentEpoch !== undefined && payload.expectedCurrentEpoch !== existingEpoch) {
          const err = new Error('Conflict') as Error & { status?: number };
          err.status = 409;
          throw err;
        }
        const now = new Date().toISOString();
        const commit: GroupE2eeEventDto = {
          id: crypto.randomUUID(),
          groupId,
          seq: ++seq,
          kind: 'COMMIT',
          epoch: payload.epoch,
          senderUserId: userId,
          senderDeviceId: payload.senderDeviceId,
          targetDeviceId: null,
          payloadB64: payload.commitPayloadB64,
          createdAt: now,
        };
        events.push(commit);
        const welcomes = payload.welcomes.map((w) => {
          const dto: GroupE2eeEventDto = {
            id: crypto.randomUUID(),
            groupId,
            seq: ++seq,
            kind: 'WELCOME',
            epoch: payload.epoch,
            senderUserId: userId,
            senderDeviceId: payload.senderDeviceId,
            targetDeviceId: w.targetDeviceId,
            payloadB64: w.payloadB64,
            createdAt: now,
          };
          events.push(dto);
          return dto;
        });
        return { commit, welcomes };
      },
      async getGroupEvents(groupId, deviceId, afterSeq) {
        return events.filter(
          (e) =>
            e.groupId === groupId &&
            e.seq > afterSeq &&
            (e.kind === 'COMMIT' || (e.kind === 'WELCOME' && e.targetDeviceId === deviceId)),
        );
      },
    };
  }

  return { clientFor, devices };
}

test('MLS engine encrypts and decrypts across members, rotates on removal, and restores via passphrase backup', async () => {
  const groupId = 'grp-mls-1';
  const groupMembers = new Map([[groupId, ['alice', 'bob', 'carol']]]);
  const server = createFakeServer(groupMembers);
  const store = createE2eeStore();

  const alice = createMlsEngine({ userId: 'alice', client: server.clientFor('alice'), store, deviceLabel: 'Alice Web' });
  const bob = createMlsEngine({ userId: 'bob', client: server.clientFor('bob'), store, deviceLabel: 'Bob Web' });
  const carol = createMlsEngine({ userId: 'carol', client: server.clientFor('carol'), store, deviceLabel: 'Carol Web' });

  await Promise.all([alice.ensureInitialized(), bob.ensureInitialized(), carol.ensureInitialized()]);

  const env1 = await alice.encryptPayload(groupId, { text: 'Hello group!' });
  assert.equal(env1.e2eeVersion, 1);
  assert.ok(!env1.e2eeCiphertext.includes('Hello group'));

  const bobDec1 = await bob.decryptPayload(groupId, 'm1', env1.e2eeCiphertext);
  assert.equal(bobDec1?.text, 'Hello group!');
  const carolDec1 = await carol.decryptPayload(groupId, 'm1', env1.e2eeCiphertext);
  assert.equal(carolDec1?.text, 'Hello group!');

  // Re-reading a decrypted message uses local cache cleanly.
  const bobCached = await bob.decryptPayload(groupId, 'm1', env1.e2eeCiphertext);
  assert.equal(bobCached?.text, 'Hello group!');

  // Remove Carol -> Alice commits removal -> Carol cannot decrypt new messages.
  groupMembers.set(groupId, ['alice', 'bob']);
  const env2 = await alice.encryptPayload(groupId, { text: 'After Carol left' });
  const bobDec2 = await bob.decryptPayload(groupId, 'm2', env2.e2eeCiphertext);
  assert.equal(bobDec2?.text, 'After Carol left');
  const carolDec2 = await carol.decryptPayload(groupId, 'm2', env2.e2eeCiphertext);
  assert.equal(carolDec2, null);

  // Save passphrase-encrypted backup for Bob, then restore on a brand-new empty store.
  await bob.createBackup('StrongPass!2026');
  const freshStore = createE2eeStore();
  const bobNewLaptop = createMlsEngine({ userId: 'bob', client: server.clientFor('bob'), store: freshStore });
  await assert.rejects(() => bobNewLaptop.restoreBackup('WrongPassword!'), /Incorrect recovery passphrase/);
  const restored = await bobNewLaptop.restoreBackup('StrongPass!2026');
  assert.equal(restored, true);
  assert.equal((await bobNewLaptop.decryptPayload(groupId, 'm1', env1.e2eeCiphertext))?.text, 'Hello group!');
  assert.equal((await bobNewLaptop.decryptPayload(groupId, 'm2', env2.e2eeCiphertext))?.text, 'After Carol left');
});

test('encrypted media AES-256-GCM detects tampering and key backups use strong PBKDF2', async () => {
  const original = new TextEncoder().encode('secret photo binary payload').buffer;
  const enc = await encryptMediaBytes(original);
  assert.notDeepEqual(new Uint8Array(enc.ciphertext), new Uint8Array(original));

  const dec = await decryptMediaBytes(enc.ciphertext, enc.keyB64, enc.ivB64, enc.sha256B64);
  assert.equal(new TextDecoder().decode(dec), 'secret photo binary payload');

  const tampered = new Uint8Array(enc.ciphertext.slice(0));
  tampered[0] ^= 0xff;
  await assert.rejects(
    () => decryptMediaBytes(tampered.buffer, enc.keyB64, enc.ivB64, enc.sha256B64),
    /integrity check/,
  );

  const thumb = await encryptThumbnailBytes(new TextEncoder().encode('thumb').buffer, enc.keyB64);
  const decThumb = await decryptMediaBytes(thumb.ciphertext, enc.keyB64, thumb.thumbIvB64);
  assert.equal(new TextDecoder().decode(decThumb), 'thumb');

  const backup = await encryptKeyBackup('MySecret#Pass1', '{"ok":true}', 100_000);
  assert.equal(backup.kdf, 'PBKDF2-SHA256');
  assert.equal(await decryptKeyBackup('MySecret#Pass1', backup), '{"ok":true}');
  await assert.rejects(() => encryptKeyBackup('short', '{}', 100_000), /at least 8/);
});

test('safety numbers are symmetric and chatLogic/MessageMeta handle E2EE frames and previews', async () => {
  const fp1 = await computeSafetyNumber(['pub-a'], ['pub-b']);
  const fp2 = await computeSafetyNumber(['pub-b'], ['pub-a']);
  const fpChanged = await computeSafetyNumber(['pub-a-new'], ['pub-b']);
  assert.equal(fp1, fp2);
  assert.notEqual(fp1, fpChanged);
  assert.equal(fp1.split(' ').length, 12);

  const { parseChatFrame, messagePreviewText, canForwardMessage } = await vite.ssrLoadModule(
    '/src/features/chat/chatLogic.ts',
  );
  assert.deepEqual(
    parseChatFrame(JSON.stringify({ type: 'E2EE_COMMIT', groupId: 'g1', e2eeEpoch: 3, e2eeSeq: 9 })),
    { type: 'E2EE_COMMIT', groupId: 'g1', userId: undefined, e2eeEpoch: 3, e2eeSeq: 9, targetDeviceId: undefined },
  );
  const encMsg = {
    messageId: 'm-enc',
    groupId: 'g1',
    senderId: 'u1',
    type: 'TEXT' as const,
    body: null,
    createdAt: '2026-12-31T08:00:00Z',
    deleted: false,
    e2eeVersion: 1,
    e2eeCiphertext: 'ct',
  };
  assert.equal(messagePreviewText(encMsg), 'Encrypted message');
  assert.equal(canForwardMessage(encMsg), false);

  const { MessageMeta } = await vite.ssrLoadModule('/src/features/chat/cards/MessageMeta.tsx');
  const html = renderToStaticMarkup(React.createElement(MessageMeta, { message: encMsg, own: true, read: false }));
  assert.match(html, /End-to-end encrypted/);
  assert.match(html, /cu-chat-e2ee-lock/);
});
