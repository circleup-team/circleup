import { useCallback, useEffect, useState } from 'react';
import { useToast } from '../../components/ui/index.ts';
import { formatApiErrorMessage } from '../groups/validation.ts';
import type { CallButtonViewProps } from './CallButton.tsx';
import { useOptionalCalls } from './callsContext.ts';
import { CallsApiError, type ActiveCallDto, type CallType } from './types.ts';

/** The group's call and how to start or join one; null outside a CallsProvider. */
export function useGroupCall(
  groupId: string,
  initialActiveCall?: ActiveCallDto | null,
): Omit<CallButtonViewProps, 'compact'> | null {
  const calls = useOptionalCalls();
  const client = calls?.client;
  const subscribe = calls?.subscribe;
  const startCall = calls?.startCall;
  const { showToast } = useToast();
  const [activeCall, setActiveCall] = useState<ActiveCallDto | null>(initialActiveCall ?? null);
  const [loading, setLoading] = useState(initialActiveCall === undefined);
  const [starting, setStarting] = useState<CallType | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);

  useEffect(() => {
    if (initialActiveCall !== undefined && reloadNonce === 0) {
      return;
    }
    if (!client) return;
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
      subscribe?.((signal) => {
        const signalGroup = signal.kind === 'ringing' ? signal.call.groupId : signal.groupId;
        if (signalGroup === groupId) {
          setReloadNonce((n) => n + 1);
        }
      }),
    [subscribe, groupId],
  );

  const handleStart = useCallback(
    async (type: CallType) => {
      if (!startCall) return;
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

  if (!calls) return null;
  return {
    activeCall,
    loading,
    starting,
    onStart: (type) => void handleStart(type),
    onJoin: (callId) => calls.openCall(callId, { autoJoin: true }),
  };
}
