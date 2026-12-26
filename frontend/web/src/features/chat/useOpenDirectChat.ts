import { useState } from 'react';
import { useOptionalRouter } from '../../app/routerContext.ts';
import { useToast } from '../../components/ui/index.ts';
import { useAuth } from '../../shared/auth/index.ts';
import { isFlagOn } from '../../shared/flags/index.ts';
import { formatApiErrorMessage } from '../groups/validation.ts';
import { openDirectChatWithUser } from './directChatNavigation.ts';
import type { DirectChatDto } from './types.ts';

export interface OpenDirectChatOptions {
  onNavigate?: (path: string) => void;
  onOpened?: (chat: DirectChatDto) => void;
}

/**
 * Starts or opens the 1:1 chat with {@code targetUserId}. {@code open} is null when direct chat is off,
 * for the signed-in user themselves, or without a router.
 */
export function useOpenDirectChat(targetUserId: string, { onNavigate, onOpened }: OpenDirectChatOptions = {}) {
  const { authorizedFetch, apiBaseUrl, user } = useAuth();
  const { showToast } = useToast();
  const router = useOptionalRouter();
  const [busy, setBusy] = useState(false);
  const navigate = onNavigate ?? router?.navigate;

  if (!navigate || !isFlagOn('FEATURE_DIRECT_CHAT') || user?.id === targetUserId) return { open: null, busy };

  async function open() {
    if (!navigate || busy) return;
    setBusy(true);
    try {
      onOpened?.(await openDirectChatWithUser(authorizedFetch, apiBaseUrl, targetUserId, navigate));
    } catch (err) {
      showToast({
        tone: 'danger',
        title: 'Could not open chat',
        message: formatApiErrorMessage(err, 'Unable to open direct chat.'),
      });
    } finally {
      setBusy(false);
    }
  }
  return { open, busy };
}
