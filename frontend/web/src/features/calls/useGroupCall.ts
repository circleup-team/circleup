import { createElement, useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useToast } from '../../components/ui/index.ts';
import { useAuth } from '../../shared/auth/index.ts';
import { isFlagOn } from '../../shared/flags/index.ts';
import { createGroupsClient } from '../groups/groupsClient.ts';
import { formatApiErrorMessage } from '../groups/validation.ts';
import type { CallButtonViewProps } from './CallButton.tsx';
import { buildDisplayNames, displayNameFor } from './callNames.ts';
import { StartCallModal } from './StartCallModal.tsx';
import { useCallEntry } from './useCallEntry.ts';
import { useOptionalCalls } from './callsContext.ts';
import { CallsApiError, type ActiveCallDto, type CallType } from './types.ts';

export interface GroupCall extends Omit<CallButtonViewProps, 'compact'> {
  reload: () => void;
  /** The dialog that asks whom to call, while it is open. Render it where it stays mounted. */
  picker: ReactNode;
}

/** The group's call and how to start or join one; null outside a CallsProvider. */
export function useGroupCall(
  groupId: string,
  initialActiveCall?: ActiveCallDto | null,
): GroupCall | null {
  const calls = useOptionalCalls();
  const callEntry = useCallEntry();
  const client = calls?.client;
  const subscribe = calls?.subscribe;
  const startCall = calls?.startCall;
  const { showToast } = useToast();
  const { authorizedFetch, apiBaseUrl, user } = useAuth();
  const groupsClient = useMemo(() => createGroupsClient(authorizedFetch, apiBaseUrl), [authorizedFetch, apiBaseUrl]);
  const [picking, setPicking] = useState<{ type: CallType; people: { userId: string; name: string }[] } | null>(null);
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

  const reload = useCallback(() => setReloadNonce((n) => n + 1), []);

  const handleStart = useCallback(
    async (type: CallType, memberIds: string[] | null = null) => {
      if (!startCall) return;
      if (callEntry.inCall) {
        callEntry.returnToCall();
        return;
      }
      setStarting(type);
      try {
        await startCall(groupId, type, memberIds);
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
        setPicking(null);
      }
    },
    [callEntry, groupId, showToast, startCall],
  );

  /** Asks whom to call; with only one other member there is nothing to ask. */
  const askWhom = useCallback(
    async (type: CallType) => {
      if (callEntry.inCall) {
        callEntry.returnToCall();
        return;
      }
      if (!isFlagOn('FEATURE_CALL_MEMBERS')) return handleStart(type);
      setStarting(type);
      try {
        const members = await groupsClient.listGroupMembers(groupId);
        const names = buildDisplayNames(members);
        const people = members
          .filter((member) => member.userId !== user?.id)
          .map(({ userId }) => ({ userId, name: displayNameFor(userId, names) }));
        if (people.length <= 1) return handleStart(type);
        setPicking({ type, people });
        setStarting(null);
      } catch (err) {
        setStarting(null);
        showToast({
          tone: 'danger',
          title: 'Could not start call',
          message: formatApiErrorMessage(err, 'Unable to load the members of this group.'),
        });
      }
    },
    [callEntry, groupId, groupsClient, handleStart, showToast, user?.id],
  );

  if (!calls) return null;
  return {
    activeCall,
    loading,
    starting,
    inCall: callEntry.inCall,
    onReturnToCall: callEntry.returnToCall,
    onStart: (type) => void callEntry.guard(() => askWhom(type)),
    reload,
    picker: picking
      ? createElement(StartCallModal, {
          ...picking,
          busy: starting !== null,
          onStart: (memberIds) => void handleStart(picking.type, memberIds),
          onClose: () => setPicking(null),
        })
      : null,
    onJoin: (callId) => callEntry.guard(() => calls.openCall(callId, { autoJoin: true })),
  };
}
