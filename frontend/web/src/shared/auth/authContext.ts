import { createContext } from 'react';
import type { AuthSession, GoogleCompleteRequest, GoogleSignInResult, LoginRequest, ProfileUpdate, LogoutResponse, RegisterRequest, UserSummaryDto } from './types.ts';

export interface AuthContextValue {
  session: AuthSession | null;
  user: UserSummaryDto | null;
  accessToken: string | null;
  isAuthenticated: boolean;
  isAdmin: boolean;
  isInitializing: boolean;
  /** The session ended by itself and the user has not been told yet. */
  sessionExpired: boolean;
  acknowledgeSessionExpired: () => void;
  apiBaseUrl: string;
  login: (request: LoginRequest) => Promise<AuthSession>;
  register: (request: RegisterRequest) => Promise<AuthSession>;
  googleSignIn: (credential: string) => Promise<GoogleSignInResult>;
  googleComplete: (request: GoogleCompleteRequest) => Promise<AuthSession>;
  profile: (update?: ProfileUpdate) => Promise<UserSummaryDto>;
  changePassword: (current: string, next: string) => Promise<void>;
  forgotPassword: (email: string) => Promise<void>;
  resetPassword: (token: string, newPassword: string) => Promise<void>;
  rememberDestination: (path: string) => void;
  takeDestination: () => string | null;
  logout: () => Promise<LogoutResponse | null>;
  refreshSession: () => Promise<AuthSession>;
  authorizedFetch: (pathOrUrl: string, init?: RequestInit) => Promise<Response>;
}

export const AuthContext = createContext<AuthContextValue | null>(null);

