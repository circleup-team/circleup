import { useCallback, useMemo } from 'react';
import { isInActiveCall } from './callSessionLogic.ts';
import { useOptionalCalls } from './callsContext.ts';

export interface CallEntry {
  /** True when a persistent call is already active in this tab. */
  inCall: boolean;
  /** ID of the active call in this tab, if any. */
  activeCallId: string | null;
  /** Consistent label shown across all call buttons while in a call. */
  returnLabel: 'Return to call';
  /** Brings the active call back to full screen. */
  returnToCall: () => void;
  /** Runs `action` only when idle; otherwise returns to the active call. */
  guard: (action: () => void | Promise<void>) => void | Promise<void>;
}

const NOOP = () => undefined;

/**
 * Shared guard for every call entry point (chat header, group header, call card, contacts,
 * member profile, event panel): prevents starting a second call and offers "Return to call".
 * Safe outside a CallsProvider (returns an idle no-op guard).
 */
export function useCallEntry(): CallEntry {
  const calls = useOptionalCalls();
  const inCall = Boolean(
    calls && calls.persistentCalls && calls.activeSession && isInActiveCall(calls.callStatus),
  );
  const activeCallId = inCall ? calls?.activeSession?.callId ?? null : null;
  const maximise = calls?.maximise;

  const returnToCall = useCallback(() => {
    maximise?.();
  }, [maximise]);

  const guard = useCallback(
    (action: () => void | Promise<void>) => {
      if (inCall) {
        maximise?.();
        return undefined;
      }
      return action();
    },
    [inCall, maximise],
  );

  return useMemo<CallEntry>(
    () => ({
      inCall,
      activeCallId,
      returnLabel: 'Return to call',
      returnToCall: calls ? returnToCall : NOOP,
      guard,
    }),
    [activeCallId, calls, guard, inCall, returnToCall],
  );
}
