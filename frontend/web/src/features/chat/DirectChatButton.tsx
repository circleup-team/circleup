import { Button, Icon } from '../../components/ui/index.ts';
import type { DirectChatDto } from './types.ts';
import { useOpenDirectChat } from './useOpenDirectChat.ts';

export interface DirectChatButtonProps {
  targetUserId: string;
  displayName: string;
  compact?: boolean;
  label?: string;
  variant?: 'primary' | 'secondary' | 'ghost';
  onNavigate?: (path: string) => void;
  onOpened?: (chat: DirectChatDto) => void;
}

/** Starts or opens a 1:1 direct chat; renders nothing where that is not possible. */
export function DirectChatButton({
  targetUserId,
  displayName,
  compact = false,
  label = 'Message',
  variant = 'secondary',
  onNavigate,
  onOpened,
}: DirectChatButtonProps) {
  const { open, busy } = useOpenDirectChat(targetUserId, { onNavigate, onOpened });
  if (!open) return null;
  return (
    <Button
      variant={variant}
      size="sm"
      aria-label={`Message ${displayName}`}
      title={label}
      loading={busy}
      disabled={busy}
      onClick={(event) => {
        event.stopPropagation();
        void open();
      }}
    >
      <Icon name="send" size={14} />
      {!compact && <span>{label}</span>}
    </Button>
  );
}
