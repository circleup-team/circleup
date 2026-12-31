import { Badge, Button, Icon } from '../../components/ui/index.ts';
import { useOptionalCalls } from './callsContext.ts';
import { useGroupCall } from './useGroupCall.ts';
import type { ActiveCallDto, CallType } from './types.ts';
import './calls.css';

export interface CallButtonProps {
  groupId: string;
  /** Pre-seeded state for tests; otherwise loaded from {@code GET .../calls/active}. */
  initialActiveCall?: ActiveCallDto | null;
}

export interface CallButtonViewProps {
  activeCall: ActiveCallDto | null;
  loading?: boolean;
  starting?: CallType | null;
  inCall?: boolean;
  onReturnToCall?: () => void;
  onStart: (type: CallType) => void;
  onJoin: (callId: string) => void;
  /** Little room: only "Join call" / "Return to call" is shown; starting a call is in the header's menu. */
  compact?: boolean;
}

/** Presentational part of {@link CallButton}: start buttons, Join, or Return to call when busy. */
export function CallButtonView({
  activeCall,
  loading = false,
  starting = null,
  inCall = false,
  onReturnToCall,
  onStart,
  onJoin,
  compact = false,
}: CallButtonViewProps) {
  if (inCall && onReturnToCall) {
    return (
      <div className="cu-call-button-group" role="group" aria-label="Active call">
        <Button variant="primary" size="sm" onClick={onReturnToCall}>
          Return to call
        </Button>
      </div>
    );
  }

  if (activeCall && activeCall.status !== 'ENDED') {
    const inCall = activeCall.participantIds.length;
    const label = activeCall.type === 'VIDEO' ? 'Video call' : 'Audio call';
    return (
      <div className="cu-call-button-group" role="group" aria-label="Group call">
        {!compact && (
          <Badge tone="success">
            {activeCall.status === 'RINGING' ? `${label} ringing` : `${label} · ${inCall} in call`}
          </Badge>
        )}
        <Button variant="primary" size="sm" onClick={() => onJoin(activeCall.callId)}>
          Join call
        </Button>
      </div>
    );
  }

  if (compact) return null;

  return (
    <div className="cu-call-button-group" role="group" aria-label="Start a group call">
      <button
        type="button"
        className="cu-icon-btn"
        aria-label="Start video call"
        title="Video call"
        aria-busy={starting === 'VIDEO'}
        disabled={loading || starting !== null}
        onClick={() => onStart('VIDEO')}
      >
        <Icon name="video" />
      </button>
      <button
        type="button"
        className="cu-icon-btn"
        aria-label="Start audio call"
        title="Audio call"
        aria-busy={starting === 'AUDIO'}
        disabled={loading || starting !== null}
        onClick={() => onStart('AUDIO')}
      >
        <Icon name="phone" />
      </button>
    </div>
  );
}

/**
 * Call button of the group screen (FR-CALL-01): starts an audio or video call, or joins the
 * group's call when one is already ringing or active. Follows rings and ends on the
 * notification stream so the button stays current.
 */
export function CallButton(props: CallButtonProps) {
  // Renders nothing outside a CallsProvider (e.g. isolated group page tests).
  return useOptionalCalls() ? <ConnectedCallButton {...props} /> : null;
}

function ConnectedCallButton({ groupId, initialActiveCall }: CallButtonProps) {
  const call = useGroupCall(groupId, initialActiveCall);
  if (!call) return null;
  const { picker, ...view } = call;
  return (
    <>
      <CallButtonView {...view} />
      {picker}
    </>
  );
}
