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
  const isDirect = call.callScope === 'DIRECT' || !call.groupId;
  const caller = callerName?.trim() || (isDirect ? 'Someone' : 'A group member');
  const group = groupName?.trim() || 'your group';
  const displayTarget = isDirect ? caller : group;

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
        <div className="cu-call-incoming-info">
          <div className="cu-call-incoming-avatar" aria-hidden="true">
            <span className="cu-call-ring-pulse" />
            <span className="cu-call-ring-pulse cu-call-ring-pulse-delay" />
            <span className="cu-call-incoming-initials">{initialsFor(displayTarget)}</span>
          </div>
          <p className="cu-call-incoming-kind">{isVideo ? 'Incoming video call' : 'Incoming audio call'}</p>
          <h2 id={titleId} className="cu-call-incoming-title">
            {displayTarget}
          </h2>
          <p id={descId} className="cu-call-incoming-desc">
            {isDirect ? (
              <>{caller} is calling you.</>
            ) : (
              <>
                {caller} is calling the group.
                {call.eventId ? ' This call was started for an event.' : ''}
              </>
            )}
          </p>
        </div>
        <div className="cu-call-incoming-footer">
          <div className="cu-call-incoming-actions">
            <Button
              variant="danger"
              size="lg"
              className="cu-call-decline"
              onClick={onDecline}
              disabled={busy}
              aria-label="Decline call"
            >
              <span className="cu-call-action-icon" aria-hidden="true">
                <PhoneIcon hangUp />
              </span>
              <span>Decline</span>
            </Button>
            <button
              ref={acceptRef}
              type="button"
              className="cu-btn cu-btn-primary cu-btn-lg cu-call-accept"
              onClick={onAccept}
              disabled={busy}
              aria-label={isVideo ? 'Accept video call' : 'Accept audio call'}
            >
              <span className="cu-call-action-icon" aria-hidden="true">
                <PhoneIcon />
              </span>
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
    </div>
  );
}

/** Handset glyph for Accept, and turned down for Decline. */
function PhoneIcon({ hangUp = false }: { hangUp?: boolean }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width="20"
      height="20"
      fill="currentColor"
      focusable="false"
      style={hangUp ? { transform: 'rotate(135deg)' } : undefined}
    >
      <path d="M6.6 10.8a15.1 15.1 0 0 0 6.6 6.6l2.2-2.2a1 1 0 0 1 1-.25 11.4 11.4 0 0 0 3.6.57 1 1 0 0 1 1 1V20a1 1 0 0 1-1 1A17 17 0 0 1 3 4a1 1 0 0 1 1-1h3.5a1 1 0 0 1 1 1c0 1.25.2 2.45.57 3.57a1 1 0 0 1-.25 1z" />
    </svg>
  );
}
