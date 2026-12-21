import { createContext } from 'react';
import type { AuthSession, LoginRequest, LogoutResponse, RegisterRequest, UserSummaryDto } from './types.ts';

export interface AuthContextValue {
  session: AuthSession | null;
  user: UserSummaryDto | null;
  accessToken: string | null;
  isAuthenticated: boolean;
  isAdmin: boolean;
  isInitializing: boolean;
  apiBaseUrl: string;
  login: (request: LoginRequest) => Promise<AuthSession>;
  register: (request: RegisterRequest) => Promise<AuthSession>;
  logout: () => Promise<LogoutResponse | null>;
  refreshSession: () => Promise<AuthSession>;
  authorizedFetch: (pathOrUrl: string, init?: RequestInit) => Promise<Response>;
}

export const AuthContext = createContext<AuthContextValue | null>(null);

