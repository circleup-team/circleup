import {
  getDefaultStorage,
  isAccessTokenExpiring,
  loadStoredSession,
  saveStoredSession,
  toAuthSession,
  type KeyValueStorage,
} from './tokenStorage.ts';
import {
  AuthApiError,
  type ApiErrorPayload,
  type AuthResponse,
  type AuthSession,
  type GoogleCompleteRequest,
  type GoogleSignInResult,
  type LoginRequest,
  type UserSummaryDto,
  type ProfileUpdate,
  type LogoutResponse,
  type RefreshTokenRequest,
  type RegisterRequest,
} from './types.ts';

export const DEFAULT_GATEWAY_API_BASE_URL = 'https://localhost:9443/api/v1';

export type FetchImplementation = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

export interface AuthClientOptions {
  apiBaseUrl?: string;
  fetchImpl?: FetchImplementation;
  storage?: KeyValueStorage | null;
  nowMs?: () => number;
  onSessionChange?: (session: AuthSession | null) => void;
}

/**
 * Resolves the CircleUp API gateway base URL from explicit option or {@code VITE_API_BASE_URL},
 * defaulting to APISIX HTTPS {@code https://localhost:9443/api/v1}.
 */
export function resolveApiBaseUrl(override?: string): string {
  if (override && override.trim()) {
    return override.trim().replace(/\/+$/, '');
  }
  const envUrl =
    typeof import.meta !== 'undefined' &&
    import.meta.env &&
    typeof import.meta.env.VITE_API_BASE_URL === 'string'
      ? import.meta.env.VITE_API_BASE_URL
      : '';
  if (envUrl && envUrl.trim()) {
    return withPageOrigin(envUrl.trim().replace(/\/+$/, ''));
  }
  return DEFAULT_GATEWAY_API_BASE_URL;
}

/**
 * A path such as {@code /api/v1} (used by {@code npm run dev:lan}, where the dev server proxies the
 * gateway so a phone reaches it at the page's own address) becomes an absolute URL on the page's
 * origin, so the gateway checks below see a full {@code https://} address.
 */
function withPageOrigin(url: string): string {
  if (!url.startsWith('/') || url.startsWith('//')) {
    return url;
  }
  const origin = (globalThis as { location?: { origin?: string } }).location?.origin;
  return origin && origin !== 'null' ? `${origin}${url}` : url;
}

/**
 * Auth API client integrating directly with Auth Service through the APISIX gateway,
 * including single-flight refresh-token rotation so concurrent 401/expiring requests
 * never reuse a single-use refresh token.
 */
export class AuthClient {
  readonly apiBaseUrl: string;
  private readonly fetchImpl: FetchImplementation;
  private readonly storage: KeyValueStorage | null;
  private readonly nowMs: () => number;
  private readonly onSessionChange?: (session: AuthSession | null) => void;

  private activeSession: AuthSession | null;
  private expired = false;
  private generation = 0;
  private rotation: Promise<AuthResponse> | null = null;
  private readonly listeners = new Set<() => void>();

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  private inflightRefresh: Promise<AuthSession> | null = null;

  constructor(options: AuthClientOptions = {}) {
    this.apiBaseUrl = resolveApiBaseUrl(options.apiBaseUrl);
    const gateway = new URL(this.apiBaseUrl);
    if (gateway.protocol !== 'https:' || gateway.username || gateway.password ||
        gateway.pathname !== '/api/v1' || gateway.search || gateway.hash ||
        (Number(gateway.port) >= 8081 && Number(gateway.port) <= 8087)) {
      throw new Error('Expected an HTTPS APISIX API base.');
    }
    this.fetchImpl = options.fetchImpl ?? ((input, init) => fetch(input, init));
    this.storage = options.storage === undefined ? getDefaultStorage() : options.storage;
    this.nowMs = options.nowMs ?? (() => Date.now());
    this.onSessionChange = options.onSessionChange;
    this.activeSession = loadStoredSession(this.storage);
  }

  getSession(): AuthSession | null {
    return this.activeSession;
  }

  /** The session ended by itself, not because the user signed out, and nobody has signed in since. */
  hasExpired = (): boolean => this.expired;

  /** The user has been told that the session ended. */
  acknowledgeExpired(): void {
    this.expired = false;
    this.listeners.forEach(listener => listener());
  }

  private expireSession(): void {
    this.setSession(null, true);
  }

  setSession(session: AuthSession | null, expired = false): void {
    this.expired = expired;
    this.generation++;
    this.inflightRefresh = null;
    this.rotation = null;
    this.publish(session);
  }

  private publish(session: AuthSession | null) {
    this.activeSession = session;
    try {
      saveStoredSession(session, this.storage);
    } catch {
      // Storage may be unavailable. Never keep a superseded pair on purpose.
      try { saveStoredSession(null, this.storage); } catch { /* restricted storage */ }
    }
    this.listeners.forEach(listener => listener());
    this.onSessionChange?.(session);
  }

  async register(request: RegisterRequest): Promise<AuthSession> {
    const payload: RegisterRequest = {
      name: request.name.trim(),
      email: request.email.trim(),
      phone: request.phone.trim(),
      password: request.password,
      dateOfBirth: request.dateOfBirth,
      region: request.region.trim(),
      ...(request.orgId && request.orgId.trim() ? { orgId: request.orgId.trim() } : {}),
    };
    const generation = this.generation;
    const authResponse = await this.requestJson<AuthResponse>('/auth/register', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    this.ensureCurrent(generation);
    const session = toAuthSession(authResponse, this.nowMs());
    this.setSession(session);
    return session;
  }

  async login(request: LoginRequest): Promise<AuthSession> {
    const payload: LoginRequest = {
      email: request.email.trim(),
      password: request.password,
    };
    const generation = this.generation;
    const authResponse = await this.requestJson<AuthResponse>('/auth/login', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    this.ensureCurrent(generation);
    const session = toAuthSession(authResponse, this.nowMs());
    this.setSession(session);
    return session;
  }

  /**
   * Sends a Google ID token to the server. The server verifies it; the browser never decides who the person is.
   * Returns a session for a known (or just linked) account, or asks for the missing sign-up details.
   */
  async googleSignIn(credential: string): Promise<GoogleSignInResult> {
    const generation = this.generation;
    const response = await this.requestJson<{
      status: string;
      session?: AuthResponse | null;
      signupToken?: string | null;
      email?: string | null;
      name?: string | null;
    }>('/auth/google', {
      method: 'POST',
      body: JSON.stringify({ credential }),
    });
    this.ensureCurrent(generation);
    if (response.status === 'SIGNED_IN' && response.session) {
      const session = toAuthSession(response.session, this.nowMs());
      this.setSession(session);
      return { kind: 'session', session };
    }
    if (response.status === 'PROFILE_REQUIRED' && response.signupToken) {
      return {
        kind: 'profile-required',
        signupToken: response.signupToken,
        email: response.email ?? '',
        name: response.name ?? '',
      };
    }
    throw new AuthApiError({ status: 502, code: 'INVALID_RESPONSE', message: 'Unexpected response.' });
  }

  async googleComplete(request: GoogleCompleteRequest): Promise<AuthSession> {
    const payload: GoogleCompleteRequest = {
      signupToken: request.signupToken,
      phone: request.phone.trim(),
      dateOfBirth: request.dateOfBirth,
      region: request.region.trim(),
      ...(request.orgId && request.orgId.trim() ? { orgId: request.orgId.trim() } : {}),
    };
    const generation = this.generation;
    const authResponse = await this.requestJson<AuthResponse>('/auth/google/complete', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    this.ensureCurrent(generation);
    const session = toAuthSession(authResponse, this.nowMs());
    this.setSession(session);
    return session;
  }

  /** The answer is the same whether or not the address has an account. */
  async forgotPassword(email: string): Promise<void> {
    await this.requestJson('/auth/password/forgot', {
      method: 'POST',
      body: JSON.stringify({ email: email.trim() }),
    });
  }

  /** The server signs the account out everywhere, so this browser forgets its session too. */
  async resetPassword(token: string, newPassword: string): Promise<void> {
    await this.requestJson('/auth/password/reset', {
      method: 'POST',
      body: JSON.stringify({ token, newPassword }),
    });
    if (this.activeSession) this.setSession(null);
  }

  private ensureCurrent(generation: number) {
    if (generation !== this.generation) {
      throw new AuthApiError({ status: 401, code: 'SESSION_CHANGED', message: 'Session changed.' });
    }
  }

  async refresh(): Promise<AuthSession> {
    if (this.inflightRefresh) return this.inflightRefresh;
    const current = this.activeSession;
    if (!current) throw new AuthApiError({ status: 401, code: 'INVALID_TOKEN', message: 'Sign in again.' });
    const generation = this.generation;
    const body: RefreshTokenRequest = { refreshToken: current.refreshToken };
    const rotation = this.requestJson<AuthResponse>('/auth/refresh', {
      method: 'POST', body: JSON.stringify(body),
    });
    this.rotation = rotation;
    this.inflightRefresh = rotation.then(response => {
      this.ensureCurrent(generation);
      const next = toAuthSession(response, this.nowMs());
      if (next.user.id !== current.user.id || next.user.status !== 'ACTIVE' ||
          !next.refreshToken || !next.accessToken || isAccessTokenExpiring(next, 0, this.nowMs())) {
        throw new AuthApiError({ status: 401, code: 'INVALID_TOKEN', message: 'Sign in again.' });
      }
      this.publish(next);
      return next;
    }).catch(error => {
      if (generation === this.generation) this.expireSession();
      throw error;
    }).finally(() => {
      if (this.rotation === rotation) {
        this.rotation = null;
        this.inflightRefresh = null;
      }
    });
    return this.inflightRefresh;
  }

  async logout(): Promise<LogoutResponse | null> {
    const current = this.activeSession;
    const rotation = this.rotation;
    this.setSession(null);
    if (!current) return null;
    // Revoke the replacement pair if an already dispatched rotation wins the race.
    const pair = rotation ? await rotation : current;
    return this.requestJson<LogoutResponse>('/auth/logout', {
      method: 'POST',
      headers: { Authorization: `Bearer ${pair.accessToken}` },
      body: JSON.stringify({ refreshToken: pair.refreshToken }),
    });
  }

  private gatewayTarget(path: string): string {
    const target = new URL(/^[a-z]+:/i.test(path) ? path : this.apiBaseUrl + '/' + path.replace(/^\//, ''));
    if (target.origin !== new URL(this.apiBaseUrl).origin || target.username || target.password ||
        !target.pathname.startsWith('/api/') || target.pathname === '/api/v1/auth/verify') {
      throw new AuthApiError({ status: 0, code: 'INSECURE_URL', message: 'Use the configured gateway.' });
    }
    return target.href;
  }

  async authorizedFetch(path: string, init: RequestInit = {}): Promise<Response> {
    const target = this.gatewayTarget(path);
    const generation = this.generation;
    let session = this.activeSession;
    if (!session) throw new AuthApiError({ status: 401, code: 'UNAUTHORIZED', message: 'Sign in again.' });
    const authOperation = /^\/api\/v1\/auth\/(login|register|refresh|logout)\/?$/.test(new URL(target).pathname);
    if (!authOperation && isAccessTokenExpiring(session, 30, this.nowMs())) session = await this.refresh();

    for (let attempt = 0; ; attempt++) {
      this.ensureCurrent(generation);
      const response = await this.executeWithBearer(target, init, session.accessToken);
      this.ensureCurrent(generation);
      if (authOperation || (response.status !== 401 && response.status !== 403)) return response;
      const code = (await parseApiErrorSafe(response.clone()))?.error;
      this.ensureCurrent(generation);
      if (code === 'INVALID_CURRENT_PASSWORD') return response;
      if (code === 'ACCOUNT_BLOCKED' || code === 'TOKEN_REVOKED' || (response.status === 401 && attempt > 0)) {
        if (session.accessToken === this.activeSession?.accessToken) this.expireSession();
        return response;
      }
      if (response.status === 403) return response;
      // A delayed 401 may refer to a token already replaced by another request.
      session = this.activeSession && this.activeSession.accessToken !== session.accessToken
        ? this.activeSession : await this.refresh();
    }
  }

  async profile(update?: ProfileUpdate): Promise<UserSummaryDto> {
    const generation = this.generation;
    const response = await this.authorizedFetch('/users/me', update ? {
      method: 'PUT',
      body: JSON.stringify({ name: update.name.trim(), email: update.email.trim(),
        phone: update.phone.trim(), avatarUrl: update.avatarUrl?.trim() || null }),
    } : { method: 'GET', cache: 'no-store' });
    if (!response.ok) throw await responseError(response);
    const user: UserSummaryDto = await response.json();
    this.ensureCurrent(generation);
    if (!this.activeSession || user.id !== this.activeSession.user.id || user.status !== 'ACTIVE') {
      this.expireSession();
      throw new AuthApiError({ status: 401, code: 'INVALID_TOKEN', message: 'Sign in again.' });
    }
    this.publish({ ...this.activeSession, user });
    return user;
  }

  async changePassword(currentPassword: string, newPassword: string): Promise<void> {
    const generation = this.generation;
    const response = await this.authorizedFetch('/users/me/password', {
      method: 'PUT', body: JSON.stringify({ currentPassword, newPassword }),
    });
    if (!response.ok) throw await responseError(response);
    this.ensureCurrent(generation);
    this.setSession(null);
  }

  private async executeWithBearer(target: string, init: RequestInit, accessToken: string): Promise<Response> {
    const headers = new Headers(init.headers);
    for (const key of Array.from(headers.keys())) {
      if (key.startsWith('x-user-')) headers.delete(key);
    }
    headers.set('Authorization', `Bearer ${accessToken}`);
    if (init.body && !headers.has('Content-Type')) {
      headers.set('Content-Type', 'application/json');
    }

    try {
      return await this.fetchImpl(target, { ...init, headers, redirect: 'error' });
    } catch {
      throw new AuthApiError({
        status: 0,
        code: 'NETWORK_ERROR',
        message: 'Network failure calling API gateway',
        isNetworkError: true,
      });
    }
  }

  private async requestJson<T>(relativePath: string, init: RequestInit): Promise<T> {
    const url = `${this.apiBaseUrl}${relativePath}`;
    const headers = new Headers(init.headers ?? {});
    if (!headers.has('Accept')) {
      headers.set('Accept', 'application/json');
    }
    if (init.body && !headers.has('Content-Type')) {
      headers.set('Content-Type', 'application/json');
    }

    let response: Response;
    try {
      response = await this.fetchImpl(url, { ...init, headers, redirect: 'error' });
    } catch {
      throw new AuthApiError({
        status: 0,
        code: 'NETWORK_ERROR',
        message: 'Network failure calling API gateway',
        path: relativePath,
        isNetworkError: true,
      });
    }

    if (!response.ok) {
      const parsed = await parseApiErrorSafe(response);
      throw new AuthApiError({
        status: parsed?.status ?? response.status,
        code: parsed?.error ?? `HTTP_${response.status}`,
        message: 'Request failed',
        path: parsed?.path ?? relativePath,
        fieldErrors: Array.isArray(parsed?.fieldErrors) ? parsed.fieldErrors : [],
      });
    }

    return (await response.json()) as T;
  }
}

async function responseError(response: Response) {
  const payload = await parseApiErrorSafe(response);
  return new AuthApiError({ status: response.status, code: payload?.error ?? 'REQUEST_FAILED',
    message: 'The request could not be completed.' });
}

export async function parseApiErrorSafe(response: Response): Promise<ApiErrorPayload | null> {
  try {
    const raw = await response.text();
    if (!raw) {
      return null;
    }
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') {
      return null;
    }
    return parsed as ApiErrorPayload;
  } catch {
    return null;
  }
}

/**
 * Default singleton {@link AuthClient} configured against APISIX HTTPS gateway.
 */
export const defaultAuthClient = new AuthClient();

