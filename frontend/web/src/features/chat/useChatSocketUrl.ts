import { useCallback, useEffect, useRef } from 'react';
import { isAccessTokenExpiring, useAuth } from '../../shared/auth/index.ts';
import { buildChatSocketUrl } from './chatLogic.ts';

/** The {@code /ws/chat} URL with a token that is still valid; the function itself never changes. */
export function useChatSocketUrl(): () => Promise<string | null> {
  const { apiBaseUrl, session, refreshSession } = useAuth();
  const sessionRef = useRef(session);
  useEffect(() => {
    sessionRef.current = session;
  }, [session]);
  return useCallback(async () => {
    let current = sessionRef.current;
    if (!current?.accessToken) return null;
    if (isAccessTokenExpiring(current, 30)) current = await refreshSession();
    return buildChatSocketUrl(apiBaseUrl, current.accessToken);
  }, [apiBaseUrl, refreshSession]);
}
