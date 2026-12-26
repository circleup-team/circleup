/**
 * Role assigned to an authenticated CircleUp user.
 */
export type UserRole = 'USER' | 'ADMIN';

/**
 * Account status enforced by Auth Service and APISIX forward-auth.
 */
export type UserStatus = 'ACTIVE' | 'BLOCKED';

/**
 * Public user summary returned inside {@link AuthResponse} (never contains password or token hashes).
 */
export interface UserSummaryDto {
  id: string;
  name: string;
  email: string;
  phone: string;
  region: string;
  orgId: string | null;
  role: UserRole;
  status: UserStatus;
  avatarUrl: string | null;
  createdAt: string;
}

export type ProfileUpdate = Pick<UserSummaryDto, 'name' | 'email' | 'phone' | 'avatarUrl'>;

/**
 * Payload sent to {@code POST /api/v1/auth/register}.
 */
export interface RegisterRequest {
  name: string;
  email: string;
  phone: string;
  password: string;
  dateOfBirth: string;
  region: string;
  orgId?: string;
}

/**
 * Second step of a first-time Google sign-up, sent to {@code POST /api/v1/auth/google/complete}.
 * Name and email come from the signed {@code signupToken}, so they are not part of the request.
 */
export interface GoogleCompleteRequest {
  signupToken: string;
  phone: string;
  dateOfBirth: string;
  region: string;
  orgId?: string;
}

/**
 * A Google account that was verified by the server but has no CircleUp account yet: the app must ask for
 * date of birth, phone and region and then call {@code googleComplete}.
 */
export interface GoogleProfileRequired {
  signupToken: string;
  email: string;
  name: string;
}

/** Result of {@code POST /api/v1/auth/google}: signed in, or more details are needed first. */
export type GoogleSignInResult =
  | { kind: 'session'; session: AuthSession }
  | ({ kind: 'profile-required' } & GoogleProfileRequired);

/**
 * Payload sent to {@code POST /api/v1/auth/login}.
 */
export interface LoginRequest {
  email: string;
  password: string;
}

/**
 * Payload sent to {@code POST /api/v1/auth/refresh}.
 */
export interface RefreshTokenRequest {
  refreshToken: string;
}

/**
 * Optional payload sent to {@code POST /api/v1/auth/logout}.
 */
export interface LogoutRequest {
  refreshToken?: string;
}

/**
 * Response returned by {@code POST /api/v1/auth/logout}.
 */
export interface LogoutResponse {
  message: string;
  revokedAt: string;
}

/**
 * Response returned by {@code POST /api/v1/auth/register}, {@code /login}, and {@code /refresh}.
 */
export interface AuthResponse {
  accessToken: string;
  refreshToken: string;
  tokenType: string;
  expiresIn: number;
  user: UserSummaryDto;
}

/**
 * Individual Jakarta validation field error inside {@link ApiError}.
 */
export interface ApiFieldError {
  field: string;
  message: string;
}

/**
 * Standard CircleUp error payload returned across microservices and APISIX gateway.
 */
export interface ApiErrorPayload {
  timestamp?: string;
  status: number;
  error: string;
  message: string;
  path?: string;
  fieldErrors?: ApiFieldError[];
}

/**
 * Decoded non-sensitive RS256 access token claims used for expiry and identity inspection on the client.
 */
export interface JwtClaims {
  sub?: string;
  role?: UserRole | string;
  region?: string;
  orgId?: string;
  jti?: string;
  iat?: number;
  exp?: number;
}

/**
 * Persisted authentication session stored by the client.
 */
export interface AuthSession {
  accessToken: string;
  refreshToken: string;
  tokenType: string;
  expiresAtMs: number;
  user: UserSummaryDto;
}

/**
 * Rich error thrown by {@code authClient} for non-2xx HTTP responses or network failures.
 */
export class AuthApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly path?: string;
  readonly fieldErrors: readonly ApiFieldError[];
  readonly isNetworkError: boolean;

  constructor(options: {
    status: number;
    code: string;
    message: string;
    path?: string;
    fieldErrors?: readonly ApiFieldError[];
    isNetworkError?: boolean;
  }) {
    super(options.message);
    this.name = 'AuthApiError';
    this.status = options.status;
    this.code = options.code;
    this.path = options.path;
    this.fieldErrors = options.fieldErrors ?? [];
    this.isNetworkError = Boolean(options.isNetworkError);
  }
}

