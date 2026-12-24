import { useCallback, useEffect, useState } from 'react';
import { Badge, Button, Icon, useToast } from '../../components/ui/index.ts';
import { formatApiErrorMessage } from '../groups/validation.ts';
import { useCalls, useOptionalCalls } from './callsContext.ts';
import { CallsApiError, type ActiveCallDto, type CallType } from './types.ts';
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
  onStart: (type: CallType) => void;
  onJoin: (callId: string) => void;
}

/** Presentational part of {@link CallButton}: start buttons, or Join when the group has a call. */
export function CallButtonView({ activeCall, loading = false, starting = null, onStart, onJoin }: CallButtonViewProps) {
  if (activeCall && activeCall.status !== 'ENDED') {
    const inCall = activeCall.participantIds.length;
    const label = activeCall.type === 'VIDEO' ? 'Video call' : 'Audio call';
    return (
      <div className="cu-call-button-group" role="group" aria-label="Group call">
        <Badge tone="success">
          {activeCall.status === 'RINGING' ? `${label} ringing` : `${label} · ${inCall} in call`}
        </Badge>
        <Button variant="primary" size="sm" onClick={() => onJoin(activeCall.callId)}>
          Join call
        </Button>
      </div>
    );
  }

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
  const { client, startCall, openCall, subscribe } = useCalls();
  const { showToast } = useToast();
  const [activeCall, setActiveCall] = useState<ActiveCallDto | null>(initialActiveCall ?? null);
  const [loading, setLoading] = useState(initialActiveCall === undefined);
  const [starting, setStarting] = useState<CallType | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);

  useEffect(() => {
    if (initialActiveCall !== undefined && reloadNonce === 0) {
      return;
    }
    let cancelled = false;
    client
      .getActiveCall(groupId)
      .then((call) => {
        if (!cancelled) setActiveCall(call);
      })
      .catch(() => {
        if (!cancelled) setActiveCall(null);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [client, groupId, initialActiveCall, reloadNonce]);

  useEffect(
    () =>
      subscribe((signal) => {
        const signalGroup = signal.kind === 'ringing' ? signal.call.groupId : signal.groupId;
        if (signalGroup === groupId) {
          setReloadNonce((n) => n + 1);
        }
      }),
    [subscribe, groupId],
  );

  const handleStart = useCallback(
    async (type: CallType) => {
      setStarting(type);
      try {
        await startCall(groupId, type);
      } catch (err) {
        if (err instanceof CallsApiError && err.status === 409) {
          showToast({
            tone: 'info',
            title: 'Call already in progress',
            message: 'This group already has a call. Join it instead.',
          });
          setReloadNonce((n) => n + 1);
        } else {
          showToast({
            tone: 'danger',
            title: 'Could not start call',
            message: formatApiErrorMessage(err, 'Unable to start the call.'),
          });
        }
      } finally {
        setStarting(null);
      }
    },
    [groupId, showToast, startCall],
  );

  return (
    <CallButtonView
      activeCall={activeCall}
      loading={loading}
      starting={starting}
      onStart={(type) => void handleStart(type)}
      onJoin={(callId) => openCall(callId, { autoJoin: true })}
    />
  );
}
