import { base64ToBytes, bytesToBase64, toArrayBuffer } from './base64.ts';

export interface EncryptedMediaResult {
  ciphertext: ArrayBuffer;
  keyB64: string;
  ivB64: string;
  sha256B64: string;
}

async function importAesKey(rawKey: Uint8Array<ArrayBuffer>): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', rawKey, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

async function sha256Base64(data: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', data);
  return bytesToBase64(new Uint8Array(digest));
}

/** Encrypts raw media bytes client-side with a fresh random AES-256-GCM key and 96-bit IV. */
export async function encryptMediaBytes(plaintext: ArrayBuffer): Promise<EncryptedMediaResult> {
  const keyBytes = crypto.getRandomValues(new Uint8Array(new ArrayBuffer(32)));
  const iv = crypto.getRandomValues(new Uint8Array(new ArrayBuffer(12)));
  const key = await importAesKey(keyBytes);
  const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plaintext);
  const sha256B64 = await sha256Base64(ciphertext);
  return {
    ciphertext,
    keyB64: bytesToBase64(keyBytes),
    ivB64: bytesToBase64(iv),
    sha256B64,
  };
}

/** Encrypts a preview thumbnail using the attachment's AES-256-GCM key and a distinct random IV. */
export async function encryptThumbnailBytes(
  plaintext: ArrayBuffer,
  keyB64: string,
): Promise<{ ciphertext: ArrayBuffer; thumbIvB64: string }> {
  const key = await importAesKey(base64ToBytes(keyB64));
  const iv = crypto.getRandomValues(new Uint8Array(new ArrayBuffer(12)));
  const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plaintext);
  return { ciphertext, thumbIvB64: bytesToBase64(iv) };
}

/** Verifies the SHA-256 digest (when provided) and decrypts AES-256-GCM ciphertext bytes. */
export async function decryptMediaBytes(
  ciphertext: ArrayBuffer,
  keyB64: string,
  ivB64: string,
  expectedSha256B64?: string | null,
): Promise<ArrayBuffer> {
  if (expectedSha256B64) {
    const actual = await sha256Base64(ciphertext);
    if (actual !== expectedSha256B64) {
      throw new Error('Encrypted attachment failed integrity check');
    }
  }
  const key = await importAesKey(base64ToBytes(keyB64));
  const iv = base64ToBytes(ivB64);
  return crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, toArrayBuffer(new Uint8Array(ciphertext)));
}

/** Generates a JPEG thumbnail in the browser (max 480px wide) so the server never sees plaintext images. */
export async function createPhotoThumbnailBlob(file: Blob, maxWidth = 480): Promise<Blob | null> {
  if (typeof document === 'undefined' || typeof createImageBitmap === 'undefined') {
    return null;
  }
  let bitmap: ImageBitmap | null = null;
  try {
    bitmap = await createImageBitmap(file);
    const scale = bitmap.width > maxWidth ? maxWidth / bitmap.width : 1;
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(bitmap, 0, 0, width, height);
    return await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.8));
  } catch {
    return null;
  } finally {
    bitmap?.close();
  }
}
