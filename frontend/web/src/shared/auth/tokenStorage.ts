import type { AuthResponse, AuthSession, JwtClaims } from './types.ts';

export const AUTH_SESSION_STORAGE_KEY = 'circleup.auth.session.v1';

/**
 * Minimal storage interface matching {@code window.localStorage} and {@code sessionStorage},
 * enabling dependency injection in SSR and unit tests.
 */
export interface KeyValueStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/**
 * Returns browser {@code localStorage} when available, or {@code null} during SSR / restricted contexts.
 */
export function getDefaultStorage(): KeyValueStorage | null {
  if (typeof window === 'undefined') {
    return null;
  }
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/**
 * Decodes the Base64URL payload segment of a JWT without trusting its signature
 * (signature verification happens exclusively in Auth Service / APISIX).
 */
export function decodeJwtClaims(token: string | null | undefined): JwtClaims | null {
  if (!token) {
    return null;
  }
  const parts = token.split('.');
  if (parts.length !== 3 || !parts[1]) {
    return null;
  }
  try {
    const normalized = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = normalized.padEnd(normalized.length + ((4 - (normalized.length % 4)) % 4), '=');
    const json = decodeBase64Utf8(padded);
    const parsed: unknown = JSON.parse(json);
    if (!parsed || typeof parsed !== 'object') {
      return null;
    }
    return parsed as JwtClaims;
  } catch {
    return null;
  }
}

function decodeBase64Utf8(base64: string): string {
  if (typeof atob === 'function') {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new TextDecoder().decode(bytes);
  }
  throw new Error('Base64 decoder unavailable in this runtime');
}

/**
 * Computes expiration epoch milliseconds from either the JWT {@code exp} claim or {@code expiresIn} seconds.
 */
export function resolveExpiresAtMs(accessToken: string, expiresInSeconds: number, nowMs: number = Date.now()): number {
  const claims = decodeJwtClaims(accessToken);
  if (claims && typeof claims.exp === 'number' && Number.isFinite(claims.exp)) {
    return claims.exp * 1000;
  }
  const ttlMs = Number.isFinite(expiresInSeconds) && expiresInSeconds > 0 ? expiresInSeconds * 1000 : 0;
  return nowMs + ttlMs;
}

/**
 * Converts a backend {@link AuthResponse} into a persisted {@link AuthSession}.
 */
export function toAuthSession(response: AuthResponse, nowMs: number = Date.now()): AuthSession {
  return {
    accessToken: response.accessToken,
    refreshToken: response.refreshToken,
    tokenType: response.tokenType || 'Bearer',
    expiresAtMs: resolveExpiresAtMs(response.accessToken, response.expiresIn, nowMs),
    user: response.user,
  };
}

/**
 * Checks whether the session access token is expired or within {@code leewaySeconds} of expiry.
 */
export function isAccessTokenExpiring(
  session: Pick<AuthSession, 'accessToken' | 'expiresAtMs'> | null,
  leewaySeconds = 30,
  nowMs: number = Date.now(),
): boolean {
  if (!session || !session.accessToken) {
    return true;
  }
  return session.expiresAtMs <= nowMs + leewaySeconds * 1000;
}

/**
 * Loads a previously persisted session if valid JSON with required token and user fields is present.
 */
export function loadStoredSession(storage: KeyValueStorage | null = getDefaultStorage()): AuthSession | null {
  if (!storage) {
    return null;
  }
  try {
    const raw = storage.getItem(AUTH_SESSION_STORAGE_KEY);
    if (!raw) {
      return null;
    }
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') {
      storage.removeItem(AUTH_SESSION_STORAGE_KEY);
      return null;
    }
    const candidate = parsed as Partial<AuthSession>;
    if (
      typeof candidate.accessToken !== 'string' ||
      !candidate.accessToken ||
      typeof candidate.refreshToken !== 'string' ||
      !candidate.refreshToken ||
      !candidate.user ||
      typeof candidate.user.id !== 'string'
    ) {
      storage.removeItem(AUTH_SESSION_STORAGE_KEY);
      return null;
    }
    return {
      accessToken: candidate.accessToken,
      refreshToken: candidate.refreshToken,
      tokenType: typeof candidate.tokenType === 'string' && candidate.tokenType ? candidate.tokenType : 'Bearer',
      expiresAtMs: typeof candidate.expiresAtMs === 'number' ? candidate.expiresAtMs : 0,
      user: candidate.user,
    };
  } catch {
    storage.removeItem(AUTH_SESSION_STORAGE_KEY);
    return null;
  }
}

/**
 * Persists or clears the active session in storage.
 */
export function saveStoredSession(
  session: AuthSession | null,
  storage: KeyValueStorage | null = getDefaultStorage(),
): void {
  if (!storage) {
    return;
  }
  if (!session) {
    storage.removeItem(AUTH_SESSION_STORAGE_KEY);
    return;
  }
  storage.setItem(AUTH_SESSION_STORAGE_KEY, JSON.stringify(session));
}

