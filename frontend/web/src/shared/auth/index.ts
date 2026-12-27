export { AuthClient, DEFAULT_GATEWAY_API_BASE_URL, defaultAuthClient, resolveApiBaseUrl } from './authClient.ts';
export type { AuthClientOptions, FetchImplementation } from './authClient.ts';
export { AuthContext } from './authContext.ts';
export type { AuthContextValue } from './authContext.ts';
export { AuthProvider } from './AuthContext.tsx';
export type { AuthProviderProps } from './AuthContext.tsx';
export { RequireAuth } from './RequireAuth.tsx';
export type { RequireAuthProps } from './RequireAuth.tsx';
export {
  confirmationProblem,
  emailProblem,
  newPasswordProblem,
  presentAuthError,
  validateLoginInput,
  birthDateProblem,
  latestBirthDate,
  validateRegisterInput,
} from './errorMapping.ts';
export type {
  FormValidationResult,
  LoginFieldName,
  PresentedAuthError,
  RegisterFieldName,
} from './errorMapping.ts';
export { COUNTRIES, DEFAULT_COUNTRY, callingCode, fullPhoneNumber, phoneProblem } from './phoneNumber.ts';
export {
  AUTH_SESSION_STORAGE_KEY,
  decodeJwtClaims,
  getDefaultStorage,
  isAccessTokenExpiring,
  loadStoredSession,
  resolveExpiresAtMs,
  saveStoredSession,
  toAuthSession,
} from './tokenStorage.ts';
export type { KeyValueStorage } from './tokenStorage.ts';
export {
  AuthApiError,
  type ApiErrorPayload,
  type ApiFieldError,
  type AuthResponse,
  type AuthSession,
  type GoogleCompleteRequest,
  type GoogleProfileRequired,
  type GoogleSignInResult,
  type JwtClaims,
  type LoginRequest,
  type LogoutRequest,
  type LogoutResponse,
  type RefreshTokenRequest,
  type RegisterRequest,
  type UserRole,
  type UserStatus,
  type UserSummaryDto,
} from './types.ts';
export { useAuth } from './useAuth.ts';
export { googleClientId } from './googleIdentity.ts';
