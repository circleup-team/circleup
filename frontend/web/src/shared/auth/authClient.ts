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
  type LoginRequest,
  type LogoutRequest,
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
    return envUrl.trim().replace(/\/+$/, '');
  }
  return DEFAULT_GATEWAY_API_BASE_URL;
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
  private inflightRefresh: Promise<AuthSession> | null = null;

  constructor(options: AuthClientOptions = {}) {
    this.apiBaseUrl = resolveApiBaseUrl(options.apiBaseUrl);
    this.fetchImpl = options.fetchImpl ?? ((input, init) => fetch(input, init));
    this.storage = options.storage === undefined ? getDefaultStorage() : options.storage;
    this.nowMs = options.nowMs ?? (() => Date.now());
    this.onSessionChange = options.onSessionChange;
    this.activeSession = loadStoredSession(this.storage);
  }

  getSession(): AuthSession | null {
    return this.activeSession;
  }

  setSession(session: AuthSession | null): void {
    this.activeSession = session;
    saveStoredSession(session, this.storage);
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
    const authResponse = await this.requestJson<AuthResponse>('/auth/register', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    const session = toAuthSession(authResponse, this.nowMs());
    this.setSession(session);
    return session;
  }

  async login(request: LoginRequest): Promise<AuthSession> {
    const payload: LoginRequest = {
      email: request.email.trim(),
      password: request.password,
    };
    const authResponse = await this.requestJson<AuthResponse>('/auth/login', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    const session = toAuthSession(authResponse, this.nowMs());
    this.setSession(session);
    return session;
  }

  /**
   * Refreshes the active session using transactional refresh-token rotation.
   * Deduplicates concurrent calls so two parallel callers share one rotation request.
   */
  async refresh(overrideRefreshToken?: string): Promise<AuthSession> {
    if (!overrideRefreshToken && this.inflightRefresh) {
      return this.inflightRefresh;
    }

    const tokenToUse = overrideRefreshToken ?? this.activeSession?.refreshToken;
    if (!tokenToUse) {
      this.setSession(null);
      throw new AuthApiError({
        status: 401,
        code: 'INVALID_TOKEN',
        message: 'No refresh token is available.',
        path: '/api/v1/auth/refresh',
      });
    }

    const refreshPromise = (async () => {
      try {
        const body: RefreshTokenRequest = { refreshToken: tokenToUse };
        const authResponse = await this.requestJson<AuthResponse>('/auth/refresh', {
          method: 'POST',
          body: JSON.stringify(body),
        });
        const rotated = toAuthSession(authResponse, this.nowMs());
        this.setSession(rotated);
        return rotated;
      } catch (err) {
        if (err instanceof AuthApiError && (err.status === 401 || err.status === 403)) {
          this.setSession(null);
        }
        throw err;
      } finally {
        this.inflightRefresh = null;
      }
    })();

    if (!overrideRefreshToken) {
      this.inflightRefresh = refreshPromise;
    }
    return refreshPromise;
  }

  /**
   * Revokes the refresh token and blacklists the access token {@code jti} in Auth Service,
   * always clearing local client state afterward even if the token already expired remotely.
   */
  async logout(): Promise<LogoutResponse | null> {
    const current = this.activeSession;
    if (!current) {
      return null;
    }

    try {
      const body: LogoutRequest = { refreshToken: current.refreshToken };
      return await this.requestJson<LogoutResponse>('/auth/logout', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${current.accessToken}`,
        },
        body: JSON.stringify(body),
      });
    } catch (err) {
      if (err instanceof AuthApiError && (err.status === 401 || err.status === 403)) {
        return null;
      }
      throw err;
    } finally {
      this.setSession(null);
    }
  }

  /**
   * Performs an authenticated API request through APISIX, refreshing proactively when the
   * access token is within 30s of expiry and retrying once on {@code 401} after rotation.
   */
  async authorizedFetch(pathOrUrl: string, init: RequestInit = {}): Promise<Response> {
    let session = this.activeSession;
    if (!session) {
      throw new AuthApiError({
        status: 401,
        code: 'UNAUTHORIZED',
        message: 'Authentication is required.',
      });
    }

    if (isAccessTokenExpiring(session, 30, this.nowMs())) {
      session = await this.refresh();
    }

    const firstResponse = await this.executeWithBearer(pathOrUrl, init, session.accessToken);
    if (firstResponse.status !== 401) {
      if (firstResponse.status === 403) {
        const cloned = await parseApiErrorSafe(firstResponse.clone());
        if (cloned?.error === 'ACCOUNT_BLOCKED') {
          this.setSession(null);
        }
      }
      return firstResponse;
    }

    // Retry once using single-flight rotated token.
    const rotated = await this.refresh();
    const retryResponse = await this.executeWithBearer(pathOrUrl, init, rotated.accessToken);
    if (retryResponse.status === 401) {
      this.setSession(null);
    }
    return retryResponse;
  }

  private async executeWithBearer(pathOrUrl: string, init: RequestInit, accessToken: string): Promise<Response> {
    if (pathOrUrl.startsWith('http://')) {
      throw new AuthApiError({
        status: 0,
        code: 'INSECURE_URL',
        message: 'Plain HTTP requests are disallowed; CircleUp requests must use HTTPS via APISIX.',
      });
    }
    const target = pathOrUrl.startsWith('https://')
      ? pathOrUrl
      : `${this.apiBaseUrl}${pathOrUrl.startsWith('/') ? '' : '/'}${pathOrUrl}`;

    const headers = new Headers(init.headers ?? {});
    headers.set('Authorization', `Bearer ${accessToken}`);
    if (init.body && !headers.has('Content-Type')) {
      headers.set('Content-Type', 'application/json');
    }

    try {
      return await this.fetchImpl(target, { ...init, headers });
    } catch (err) {
      throw new AuthApiError({
        status: 0,
        code: 'NETWORK_ERROR',
        message: err instanceof Error ? err.message : 'Network failure calling API gateway',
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
      response = await this.fetchImpl(url, { ...init, headers });
    } catch (err) {
      throw new AuthApiError({
        status: 0,
        code: 'NETWORK_ERROR',
        message: err instanceof Error ? err.message : 'Network failure calling API gateway',
        path: relativePath,
        isNetworkError: true,
      });
    }

    if (!response.ok) {
      const parsed = await parseApiErrorSafe(response);
      throw new AuthApiError({
        status: parsed?.status ?? response.status,
        code: parsed?.error ?? `HTTP_${response.status}`,
        message: parsed?.message ?? (response.statusText || 'Request failed'),
        path: parsed?.path ?? relativePath,
        fieldErrors: parsed?.fieldErrors ?? [],
      });
    }

    return (await response.json()) as T;
  }
}

async function parseApiErrorSafe(response: Response): Promise<ApiErrorPayload | null> {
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

