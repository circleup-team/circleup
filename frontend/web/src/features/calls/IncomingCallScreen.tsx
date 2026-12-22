import { useEffect, useId, useRef } from 'react';
import { Button } from '../../components/ui/index.ts';
import { initialsFor } from './callNames.ts';
import type { IncomingCall } from './types.ts';
import './calls.css';

export interface IncomingCallScreenProps {
  call: IncomingCall;
  groupName?: string | null;
  callerName?: string | null;
  busy?: boolean;
  onAccept: () => void;
  onDecline: () => void;
  onDismiss?: () => void;
}

/**
 * Full-screen ring for a group call (FR-CALL-02): who is calling, from which group, and
 * Accept / Decline. Escape hides it without declining.
 */
export function IncomingCallScreen({
  call,
  groupName,
  callerName,
  busy = false,
  onAccept,
  onDecline,
  onDismiss,
}: IncomingCallScreenProps) {
  const titleId = useId();
  const descId = useId();
  const acceptRef = useRef<HTMLButtonElement | null>(null);
  const isVideo = call.callType === 'VIDEO';
  const caller = callerName?.trim() || 'A group member';
  const group = groupName?.trim() || 'your group';

  useEffect(() => {
    acceptRef.current?.focus();
  }, [call.callId]);

  useEffect(() => {
    if (!onDismiss) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onDismiss();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onDismiss]);

  return (
    <div className="cu-call-incoming-backdrop">
      <div
        className="cu-call-incoming"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descId}
        data-call-id={call.callId}
      >
        <div className="cu-call-incoming-avatar" aria-hidden="true">
          <span className="cu-call-ring-pulse" />
          <span className="cu-call-ring-pulse cu-call-ring-pulse-delay" />
          <span className="cu-call-incoming-initials">{initialsFor(group)}</span>
        </div>
        <p className="cu-call-incoming-kind">{isVideo ? 'Incoming video call' : 'Incoming audio call'}</p>
        <h2 id={titleId} className="cu-call-incoming-title">
          {group}
        </h2>
        <p id={descId} className="cu-call-incoming-desc">
          {caller} is calling the group.
          {call.eventId ? ' This call was started for an event.' : ''}
        </p>
        <div className="cu-call-incoming-actions">
          <Button variant="danger" size="lg" onClick={onDecline} disabled={busy} aria-label="Decline call">
            Decline
          </Button>
          <button
            ref={acceptRef}
            type="button"
            className="cu-btn cu-btn-primary cu-btn-lg cu-call-accept"
            onClick={onAccept}
            disabled={busy}
            aria-label={isVideo ? 'Accept video call' : 'Accept audio call'}
          >
            <span>Accept</span>
          </button>
        </div>
        {onDismiss && (
          <button type="button" className="cu-call-incoming-dismiss" onClick={onDismiss} disabled={busy}>
            Not now
          </button>
        )}
      </div>
    </div>
  );
}
