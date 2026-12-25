import { useState, type MouseEvent } from 'react';
import { useOptionalRouter } from '../../app/routerContext.ts';
import { Button, Icon, useToast } from '../../components/ui/index.ts';
import { useAuth } from '../../shared/auth/index.ts';
import { isFlagOn } from '../../shared/flags/index.ts';
import { formatApiErrorMessage } from '../groups/validation.ts';
import { openDirectChatWithUser } from './directChatNavigation.ts';
import type { DirectChatDto } from './types.ts';

export interface DirectChatButtonProps {
  targetUserId: string;
  displayName: string;
  compact?: boolean;
  label?: string;
  variant?: 'primary' | 'secondary' | 'ghost';
  onNavigate?: (path: string) => void;
  onOpened?: (chat: DirectChatDto) => void;
}

/**
 * Starts or opens a 1:1 direct chat with {@code targetUserId}. Renders nothing when direct chat is
 * disabled, for the signed-in user themselves, or when no router navigation handler is available.
 */
export function DirectChatButton({
  targetUserId,
  displayName,
  compact = false,
  label = 'Message',
  variant = 'secondary',
  onNavigate,
  onOpened,
}: DirectChatButtonProps) {
  const { authorizedFetch, apiBaseUrl, user } = useAuth();
  const { showToast } = useToast();
  const router = useOptionalRouter();
  const [busy, setBusy] = useState(false);

  const navigate = onNavigate ?? router?.navigate;
  if (!navigate || !isFlagOn('FEATURE_DIRECT_CHAT') || user?.id === targetUserId) {
    return null;
  }

  async function handleClick(event: MouseEvent<HTMLButtonElement>) {
    event.stopPropagation();
    if (!navigate || busy) return;
    setBusy(true);
    try {
      const opened = await openDirectChatWithUser(authorizedFetch, apiBaseUrl, targetUserId, navigate);
      onOpened?.(opened);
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

  return (
    <Button
      variant={variant}
      size="sm"
      aria-label={`Message ${displayName}`}
      title={label}
      loading={busy}
      disabled={busy}
      onClick={(event) => void handleClick(event)}
    >
      <Icon name="send" size={14} />
      {!compact && <span>{label}</span>}
    </Button>
  );
}
