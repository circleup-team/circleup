import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useToast } from '../../components/ui/index.ts';
import { isAccessTokenExpiring, useAuth } from '../../shared/auth/index.ts';
import { createGroupsClient } from '../groups/groupsClient.ts';
import { formatApiErrorMessage } from '../groups/validation.ts';
import { buildDisplayNames, displayNameFor } from './callNames.ts';
import { createCallsClient, resolveCallsApiRoot, type CallsClient } from './callsClient.ts';
import { CallsContext, requestAutoJoin, type CallsContextValue } from './callsContext.ts';
import {
  buildNotificationsSocketUrl,
  callPath,
  CallSignalSocket,
  isRingFresh,
  parseCallSignal,
  resolveNotificationsSocketOverride,
  RING_TIMEOUT_MS,
  type NotificationPayload,
  type WebSocketLike,
} from './callSignals.ts';
import { IncomingCallScreen } from './IncomingCallScreen.tsx';
import { CallsApiError, type CallSignal, type IncomingCall } from './types.ts';

export interface CallsProviderProps {
  children: ReactNode;
  onNavigate: (path: string) => void;
  /** Test seam; defaults to a client built from the auth context. */
  client?: CallsClient;
  /** Test seam: render with a ring already on screen. */
  initialIncomingCall?: IncomingCall | null;
  /** Set false to skip the notification WebSocket (tests, SSR). */
  enableSocket?: boolean;
}

/**
 * Listens for call rings on Group Service's notification stream and shows the incoming-call
 * screen over any page. Also lets pages start, open and follow calls.
 */
export function CallsProvider({
  children,
  onNavigate,
  client: clientOverride,
  initialIncomingCall = null,
  enableSocket = true,
}: CallsProviderProps) {
  const { authorizedFetch, apiBaseUrl, isAuthenticated, session, refreshSession, user } = useAuth();
  const { showToast } = useToast();

  const client = useMemo(
    () => clientOverride ?? createCallsClient(authorizedFetch, apiBaseUrl),
    [clientOverride, authorizedFetch, apiBaseUrl],
  );
  const groupsClient = useMemo(
    () => createGroupsClient(authorizedFetch, apiBaseUrl),
    [authorizedFetch, apiBaseUrl],
  );

  const [incomingCall, setIncomingCall] = useState<IncomingCall | null>(initialIncomingCall);
  // Names looked up for a ring, keyed by its call so a stale lookup never labels a newer ring.
  const [ringNames, setRingNames] = useState<{ callId: string; groupName?: string; callerName?: string } | null>(null);
  const [incomingBusy, setIncomingBusy] = useState(false);
  const [connected, setConnected] = useState(false);

  const listenersRef = useRef(new Set<(signal: CallSignal) => void>());
  const notificationListenersRef = useRef(new Set<(notification: NotificationPayload) => void>());
  const handledRef = useRef(new Set<string>());
  const currentCallIdRef = useRef<string | null>(null);
  const incomingRef = useRef<IncomingCall | null>(initialIncomingCall);
  const sessionRef = useRef(session);
  const userIdRef = useRef<string | null>(user?.id ?? null);

  useEffect(() => {
    sessionRef.current = session;
    userIdRef.current = session?.user.id ?? null;
  }, [session]);

  useEffect(() => {
    incomingRef.current = incomingCall;
  }, [incomingCall]);

  const showRing = useCallback((call: IncomingCall) => {
    if (
      handledRef.current.has(call.callId) ||
      currentCallIdRef.current === call.callId ||
      call.startedBy === userIdRef.current ||
      !isRingFresh(call)
    ) {
      return;
    }
    const showing = incomingRef.current;
    if (showing && showing.callId !== call.callId && isRingFresh(showing)) {
      return;
    }
    incomingRef.current = call;
    setIncomingCall(call);
  }, []);

  const clearRing = useCallback((callId?: string) => {
    if (callId && incomingRef.current?.callId !== callId) {
      return;
    }
    incomingRef.current = null;
    setIncomingCall(null);
    setIncomingBusy(false);
  }, []);

  const markNotificationRead = useCallback(
    (notificationId: string | null) => {
      if (!notificationId) {
        return;
      }
      const root = resolveCallsApiRoot(apiBaseUrl);
      authorizedFetch(`${root}/notifications/${encodeURIComponent(notificationId)}/read`, {
        method: 'POST',
      }).catch(() => undefined);
    },
    [apiBaseUrl, authorizedFetch],
  );

  const handleSignal = useCallback(
    (signal: CallSignal) => {
      if (signal.kind === 'ringing') {
        showRing(signal.call);
      } else if (signal.kind === 'ended') {
        const wasRinging = incomingRef.current?.callId === signal.callId;
        handledRef.current.add(signal.callId);
        clearRing(signal.callId);
        if (wasRinging) {
          showToast({ tone: 'info', title: 'Missed group call', message: signal.message });
        }
      } else if (signal.kind === 'declined' && currentCallIdRef.current === signal.callId) {
        showToast({ tone: 'info', title: 'Call declined', message: signal.message });
      }
      for (const listener of Array.from(listenersRef.current)) {
        listener(signal);
      }
    },
    [clearRing, showRing, showToast],
  );

  /** Rings sent while the socket was down (page load, reconnect) are found among unread notifications. */
  const catchUpRings = useCallback(async () => {
    try {
      const root = resolveCallsApiRoot(apiBaseUrl);
      const response = await authorizedFetch(`${root}/notifications?unreadOnly=true&size=20`);
      if (!response.ok) {
        return;
      }
      const page = (await response.json()) as { content?: NotificationPayload[] };
      const rings: IncomingCall[] = [];
      for (const item of page.content ?? []) {
        const signal = parseCallSignal(item);
        if (signal?.kind === 'ringing' && isRingFresh(signal.call)) {
          rings.push(signal.call);
        }
      }
      rings.sort((a, b) => b.receivedAt - a.receivedAt);
      for (const ring of rings) {
        if (handledRef.current.has(ring.callId)) {
          continue;
        }
        try {
          const details = await client.getCall(ring.callId);
          const alreadyIn = details.participants.some((p) => p.userId === userIdRef.current);
          if (details.call.status !== 'ENDED' && !alreadyIn) {
            showRing(ring);
            return;
          }
          handledRef.current.add(ring.callId);
        } catch {
          // Call gone or not visible: skip it.
        }
      }
    } catch {
      // Best effort.
    }
  }, [apiBaseUrl, authorizedFetch, client, showRing]);

  useEffect(() => {
    if (!enableSocket || !isAuthenticated || typeof WebSocket === 'undefined') {
      return;
    }
    const override = resolveNotificationsSocketOverride();
    const socket = new CallSignalSocket({
      resolveUrl: async () => {
        let current = sessionRef.current;
        if (!current) {
          return null;
        }
        if (isAccessTokenExpiring(current, 30)) {
          current = await refreshSession();
        }
        return buildNotificationsSocketUrl(apiBaseUrl, current.accessToken, override);
      },
      onSignal: handleSignal,
      onNotification: (notification) => {
        for (const listener of Array.from(notificationListenersRef.current)) {
          listener(notification);
        }
      },
      onOpen: () => {
        setConnected(true);
        void catchUpRings();
      },
      createSocket: (url) => {
        const ws = new WebSocket(url);
        ws.addEventListener('close', () => setConnected(false));
        return ws as unknown as WebSocketLike;
      },
    });
    socket.start();
    return () => {
      socket.stop();
      setConnected(false);
    };
    // Reconnect only when the signed-in user changes, not on every token rotation.
  }, [enableSocket, isAuthenticated, user?.id, apiBaseUrl, refreshSession, handleSignal, catchUpRings]);

  // Look up the group and caller names for the ring.
  useEffect(() => {
    if (!incomingCall) {
      return;
    }
    let cancelled = false;
    const { callId } = incomingCall;
    const merge = (patch: { groupName?: string; callerName?: string }) =>
      setRingNames((prev) => ({ ...(prev?.callId === callId ? prev : {}), callId, ...patch }));
    groupsClient
      .getGroup(incomingCall.groupId)
      .then((group) => {
        if (!cancelled) merge({ groupName: group.name });
      })
      .catch(() => undefined);
    groupsClient
      .listGroupMembers(incomingCall.groupId)
      .then((members) => {
        if (!cancelled) {
          const names = buildDisplayNames(members);
          if (names.has(incomingCall.startedBy)) {
            merge({ callerName: displayNameFor(incomingCall.startedBy, names) });
          }
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [incomingCall, groupsClient]);

  // Stop ringing after the ring timeout.
  useEffect(() => {
    if (!incomingCall) {
      return;
    }
    const remaining = Math.max(0, RING_TIMEOUT_MS - (Date.now() - incomingCall.receivedAt));
    const timer = setTimeout(() => {
      handledRef.current.add(incomingCall.callId);
      clearRing(incomingCall.callId);
    }, remaining);
    return () => clearTimeout(timer);
  }, [incomingCall, clearRing]);

  const namesForRing = incomingCall && ringNames?.callId === incomingCall.callId ? ringNames : null;
  const incomingGroupName = namesForRing?.groupName ?? null;
  const incomingCallerName = namesForRing?.callerName ?? null;

  const openCall = useCallback(
    (callId: string, options?: { autoJoin?: boolean }) => {
      if (options?.autoJoin) {
        requestAutoJoin(callId);
      }
      onNavigate(callPath(callId));
    },
    [onNavigate],
  );

  const acceptIncoming = useCallback(() => {
    const call = incomingRef.current;
    if (!call) {
      return;
    }
    handledRef.current.add(call.callId);
    markNotificationRead(call.notificationId);
    clearRing();
    openCall(call.callId, { autoJoin: true });
  }, [clearRing, markNotificationRead, openCall]);

  const declineIncoming = useCallback(async () => {
    const call = incomingRef.current;
    if (!call) {
      return;
    }
    setIncomingBusy(true);
    handledRef.current.add(call.callId);
    markNotificationRead(call.notificationId);
    try {
      await client.declineCall(call.callId);
    } catch (err) {
      // 409: the call already ended or we are in it; either way the ring is over.
      if (!(err instanceof CallsApiError && (err.status === 409 || err.status === 404))) {
        showToast({
          tone: 'warning',
          title: 'Could not decline',
          message: formatApiErrorMessage(err, 'Unable to decline the call.'),
        });
      }
    } finally {
      clearRing(call.callId);
    }
  }, [client, clearRing, markNotificationRead, showToast]);

  const dismissIncoming = useCallback(() => {
    const call = incomingRef.current;
    if (call) {
      handledRef.current.add(call.callId);
    }
    clearRing();
  }, [clearRing]);

  const startCall = useCallback(
    async (groupId: string, type: 'AUDIO' | 'VIDEO') => {
      const call = await client.startCall(groupId, type);
      openCall(call.callId, { autoJoin: true });
    },
    [client, openCall],
  );

  const setCurrentCallId = useCallback(
    (callId: string | null) => {
      currentCallIdRef.current = callId;
      if (callId) {
        handledRef.current.add(callId);
        clearRing(callId);
      }
    },
    [clearRing],
  );

  const subscribe = useCallback((listener: (signal: CallSignal) => void) => {
    listenersRef.current.add(listener);
    return () => {
      listenersRef.current.delete(listener);
    };
  }, []);

  const subscribeNotifications = useCallback((listener: (notification: NotificationPayload) => void) => {
    notificationListenersRef.current.add(listener);
    return () => {
      notificationListenersRef.current.delete(listener);
    };
  }, []);

  const value = useMemo<CallsContextValue>(
    () => ({
      client,
      incomingCall,
      incomingGroupName,
      incomingCallerName,
      incomingBusy,
      acceptIncoming,
      declineIncoming,
      dismissIncoming,
      startCall,
      openCall,
      setCurrentCallId,
      subscribe,
      subscribeNotifications,
      connected,
    }),
    [
      client,
      incomingCall,
      incomingGroupName,
      incomingCallerName,
      incomingBusy,
      acceptIncoming,
      declineIncoming,
      dismissIncoming,
      startCall,
      openCall,
      setCurrentCallId,
      subscribe,
      subscribeNotifications,
      connected,
    ],
  );

  return (
    <CallsContext.Provider value={value}>
      {children}
      {incomingCall && isAuthenticated && (
        <IncomingCallScreen
          call={incomingCall}
          groupName={incomingGroupName}
          callerName={incomingCallerName}
          busy={incomingBusy}
          onAccept={acceptIncoming}
          onDecline={() => void declineIncoming()}
          onDismiss={dismissIncoming}
        />
      )}
    </CallsContext.Provider>
  );
}
