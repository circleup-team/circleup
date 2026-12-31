import { base64ToBytes, bytesToBase64, utf8Decode, utf8Encode } from './base64.ts';
import type { E2eeKeyBackupPayload } from './types.ts';

export const BACKUP_KDF = 'PBKDF2-SHA256' as const;
export const BACKUP_ITERATIONS = 600_000;

async function deriveBackupKey(
  passphrase: string,
  salt: Uint8Array<ArrayBuffer>,
  iterations: number,
  usages: KeyUsage[],
): Promise<CryptoKey> {
  const baseKey = await crypto.subtle.importKey('raw', utf8Encode(passphrase), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    usages,
  );
}

/** Encrypts a serialized E2EE key snapshot using a user-chosen recovery passphrase (never leaves client). */
export async function encryptKeyBackup(
  passphrase: string,
  snapshotJson: string,
  iterations: number = BACKUP_ITERATIONS,
): Promise<E2eeKeyBackupPayload> {
  if (passphrase.trim().length < 8) {
    throw new Error('Recovery passphrase must be at least 8 characters');
  }
  const salt = crypto.getRandomValues(new Uint8Array(new ArrayBuffer(16)));
  const iv = crypto.getRandomValues(new Uint8Array(new ArrayBuffer(12)));
  const key = await deriveBackupKey(passphrase, salt, iterations, ['encrypt']);
  const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, utf8Encode(snapshotJson));
  return {
    kdf: BACKUP_KDF,
    iterations,
    saltB64: bytesToBase64(salt),
    ivB64: bytesToBase64(iv),
    ciphertextB64: bytesToBase64(new Uint8Array(ciphertext)),
  };
}

/** Decrypts a passphrase-protected E2EE key backup blob. */
export async function decryptKeyBackup(passphrase: string, backup: E2eeKeyBackupPayload): Promise<string> {
  const salt = base64ToBytes(backup.saltB64);
  const iv = base64ToBytes(backup.ivB64);
  const ciphertext = base64ToBytes(backup.ciphertextB64);
  const key = await deriveBackupKey(passphrase, salt, backup.iterations, ['decrypt']);
  try {
    const plaintext = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ciphertext);
    return utf8Decode(new Uint8Array(plaintext));
  } catch {
    throw new Error('Incorrect recovery passphrase or corrupted backup');
  }
}

/** Deterministic 60-digit safety number across two sets of device signing public keys. */
export async function computeSafetyNumber(
  keysA: readonly string[],
  keysB: readonly string[],
): Promise<string> {
  const sideA = [...new Set(keysA)].sort().join('|');
  const sideB = [...new Set(keysB)].sort().join('|');
  const combined = sideA < sideB ? `${sideA}::${sideB}` : `${sideB}::${sideA}`;
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', utf8Encode(combined)));
  const digits: string[] = [];
  for (let i = 0; i < 12; i += 1) {
    const offset = (i * 2) % digest.length;
    const value = ((digest[offset]! << 8) | digest[(offset + 1) % digest.length]!) * 10 + (digest[(i * 3) % digest.length]! % 10);
    digits.push(String(value % 100_000).padStart(5, '0'));
  }
  return digits.join(' ');
}
