import { useState, type MouseEvent } from 'react';
import { Button, Icon, useToast } from '../../components/ui/index.ts';
import { useAuth } from '../../shared/auth/index.ts';
import { isFlagOn } from '../../shared/flags/index.ts';
import { formatApiErrorMessage } from '../groups/validation.ts';
import { startOrOpenDirectCall, useOptionalCalls } from './callsContext.ts';
import { useCallEntry } from './useCallEntry.ts';
import type { CallType } from './types.ts';

export interface DirectCallButtonsProps {
  targetUserId: string;
  displayName: string;
  compact?: boolean;
}

/**
 * Compact 1:1 Audio / Video launch buttons used in member rows. Renders nothing when direct calls
 * are switched off, for the signed-in user themselves, or outside a {@link CallsProvider}.
 */
export function DirectCallButtons({ targetUserId, displayName, compact = false }: DirectCallButtonsProps) {
  const { user } = useAuth();
  const { showToast } = useToast();
  const calls = useOptionalCalls();
  const callEntry = useCallEntry();
  const [busyType, setBusyType] = useState<CallType | null>(null);

  if (!calls || !isFlagOn('FEATURE_DIRECT_CALLS') || user?.id === targetUserId) {
    return null;
  }

  if (callEntry.inCall) {
    return (
      <Button
        variant="primary"
        size="sm"
        aria-label={callEntry.returnLabel}
        title={callEntry.returnLabel}
        onClick={(e) => {
          e.stopPropagation();
          callEntry.returnToCall();
        }}
      >
        <Icon name="phone" size={14} />
        <span>{callEntry.returnLabel}</span>
      </Button>
    );
  }

  async function launch(event: MouseEvent<HTMLButtonElement>, type: CallType) {
    event.stopPropagation();
    if (!calls || busyType !== null) return;
    setBusyType(type);
    try {
      await startOrOpenDirectCall(calls, targetUserId, type);
    } catch (err) {
      showToast({
        tone: 'danger',
        title: 'Could not start call',
        message: formatApiErrorMessage(err, 'Unable to start the call.'),
      });
    } finally {
      setBusyType(null);
    }
  }

  return (
    <>
      <Button
        variant="secondary"
        size="sm"
        aria-label={`Audio call ${displayName}`}
        title="Audio call"
        loading={busyType === 'AUDIO'}
        disabled={busyType !== null}
        onClick={(e) => void launch(e, 'AUDIO')}
      >
        <Icon name="phone" size={14} />
        {!compact && <span>Call</span>}
      </Button>
      <Button
        variant="secondary"
        size="sm"
        aria-label={`Video call ${displayName}`}
        title="Video call"
        loading={busyType === 'VIDEO'}
        disabled={busyType !== null}
        onClick={(e) => void launch(e, 'VIDEO')}
      >
        <Icon name="video" size={14} />
        {!compact && <span>Video</span>}
      </Button>
    </>
  );
}
