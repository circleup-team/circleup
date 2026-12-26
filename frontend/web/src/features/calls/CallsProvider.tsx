import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useToast } from '../../components/ui/index.ts';
import { isAccessTokenExpiring, useAuth } from '../../shared/auth/index.ts';
import { createGroupsClient } from '../groups/groupsClient.ts';
import { formatApiErrorMessage } from '../groups/validation.ts';
import { buildDisplayNames, displayNameFor } from './callNames.ts';
import { createCallsClient, resolveCallsApiRoot, type CallsClient } from './callsClient.ts';
import { answeredRing, RingLog } from './ringLog.ts';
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
import {
  buildMissedNotification,
  buildRingNotification,
  buildTestNotification,
  createRingtone,
  createSystemNotifier,
  dismissRingPrompt,
  isRingPromptDismissed,
  isRingSoundOn,
  ringDocumentTitle,
  ringTag,
  setRingSoundOn,
  shouldShowSystemRing,
  type RingAlertPermission,
  type Ringtone,
  type SystemNotifier,
} from './ringAlerts.ts';
import { RingAlertsPrompt } from './RingAlertsPrompt.tsx';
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
  /** Test seam: system notifications; defaults to the browser's, through the ring service worker. */
  notifier?: SystemNotifier;
  /** Test seam: the ringtone; defaults to a Web Audio tone. */
  ringtone?: Ringtone;
}

/** How often the tab title flips while a call rings. */
const TITLE_FLASH_MS = 1_000;

function pageIsHidden(): boolean {
  return typeof document !== 'undefined' && document.visibilityState === 'hidden';
}

function pageHasFocus(): boolean {
  return typeof document === 'undefined' || typeof document.hasFocus !== 'function' || document.hasFocus();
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
  notifier: notifierOverride,
  ringtone: ringtoneOverride,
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

  // Ring alerts outside the page: system notification, ringtone, tab title (D-14).
  const notifier = useMemo(() => notifierOverride ?? createSystemNotifier(), [notifierOverride]);
  const ringtone = useMemo(() => ringtoneOverride ?? createRingtone(), [ringtoneOverride]);
  const [alertPermission, setAlertPermission] = useState<RingAlertPermission>(() => notifier.permission());
  const [soundOn, setSoundOnState] = useState(() => isRingSoundOn());
  const [promptDismissed, setPromptDismissed] = useState(() => isRingPromptDismissed());
  /** The ring that went to the system, and with which names, so it is not re-sent for nothing. */
  const systemRingRef = useRef<{ callId: string; label: string } | null>(null);
  const ringNamesRef = useRef<{ groupName: string | null; callerName: string | null }>({
    groupName: null,
    callerName: null,
  });

  const listenersRef = useRef(new Set<(signal: CallSignal) => void>());
  const notificationListenersRef = useRef(new Set<(notification: NotificationPayload) => void>());
  const [ringLog] = useState(() => new RingLog());
  const currentCallIdRef = useRef<string | null>(null);
  /** The call screen is open: no alerts prompt over the call controls. */
  const [onCallScreen, setOnCallScreen] = useState(false);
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
      !ringLog.isNew(call) ||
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
    if (showing && ringLog.isSame(showing, call)) {
      return;
    }
    incomingRef.current = call;
    setIncomingCall(call);
  }, [ringLog]);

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

  /** A ring stopped unanswered: swap its system notification for a "missed call" one. */
  const reportMissed = useCallback(
    (call: { callId: string; groupId: string | null; callScope?: 'GROUP' | 'DIRECT' }, message?: string) => {
      const wentToSystem = systemRingRef.current?.callId === call.callId;
      void notifier.close(ringTag(call.callId));
      if (wentToSystem && (pageIsHidden() || !pageHasFocus())) {
        void notifier.show(
          buildMissedNotification(call, ringNamesRef.current.groupName, message, ringNamesRef.current.callerName),
        );
      }
    },
    [notifier],
  );

  const handleSignal = useCallback(
    (signal: CallSignal) => {
      if (signal.kind === 'ringing') {
        showRing(signal.call);
      } else if (signal.kind === 'ended') {
        const wasRinging = incomingRef.current?.callId === signal.callId;
        if (wasRinging) {
          reportMissed(
            { callId: signal.callId, groupId: signal.groupId, callScope: signal.callScope },
            signal.message,
          );
        }
        ringLog.ended(signal.callId);
        clearRing(signal.callId);
        if (wasRinging) {
          const isDirect = signal.callScope === 'DIRECT' || !signal.groupId;
          showToast({
            tone: 'info',
            title: isDirect ? 'Missed call' : 'Missed group call',
            message: signal.message,
          });
        }
      } else if (signal.kind === 'declined' && currentCallIdRef.current === signal.callId) {
        showToast({ tone: 'info', title: 'Call declined', message: signal.message });
      }
      for (const listener of Array.from(listenersRef.current)) {
        listener(signal);
      }
    },
    [clearRing, reportMissed, ringLog, showRing, showToast],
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
        if (!ringLog.isNew(ring)) {
          continue;
        }
        try {
          const details = await client.getCall(ring.callId);
          const alreadyIn = details.participants.some((p) => p.userId === userIdRef.current);
          const answered = answeredRing(details.away?.find((away) => away.userId === userIdRef.current));
          if (details.call.status !== 'ENDED' && !alreadyIn && !answered) {
            showRing(ring);
            return;
          }
          ringLog.handled(ring);
        } catch {
          // Call gone or not visible: skip it.
        }
      }
    } catch {
      // Best effort.
    }
  }, [apiBaseUrl, authorizedFetch, client, ringLog, showRing]);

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
    if (!incomingCall.groupId) {
      groupsClient
        .listContacts()
        .then((contacts) => {
          if (cancelled) return;
          const caller = contacts.find((c) => c.userId === incomingCall.startedBy);
          if (caller) {
            merge({ callerName: caller.displayName });
          }
        })
        .catch(() => undefined);
      return () => {
        cancelled = true;
      };
    }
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
      reportMissed(incomingCall);
      ringLog.handled(incomingCall);
      clearRing(incomingCall.callId);
    }, remaining);
    return () => clearTimeout(timer);
  }, [incomingCall, clearRing, reportMissed, ringLog]);

  const namesForRing = incomingCall && ringNames?.callId === incomingCall.callId ? ringNames : null;
  const incomingGroupName = namesForRing?.groupName ?? null;
  const incomingCallerName = namesForRing?.callerName ?? null;

  useEffect(() => {
    ringNamesRef.current = { groupName: incomingGroupName, callerName: incomingCallerName };
  }, [incomingGroupName, incomingCallerName]);

  /**
   * Sends the ring to the system when the page is in the background, and updates it once the
   * group and caller names are known. Called on every ring change and when the page loses sight.
   */
  const syncSystemRing = useCallback(() => {
    const call = incomingRef.current;
    if (!call) return;
    const permission = notifier.permission();
    if (!shouldShowSystemRing({ permission, hidden: pageIsHidden(), focused: pageHasFocus() })) return;
    const { groupName, callerName } = ringNamesRef.current;
    const label = `${groupName ?? ''}|${callerName ?? ''}`;
    const previous = systemRingRef.current;
    if (previous?.callId === call.callId && previous.label === label) return;
    const notification = buildRingNotification(call, groupName, callerName);
    if (previous?.callId === call.callId) {
      // Same ring, names now known: replace it quietly.
      notification.options.renotify = false;
      notification.options.silent = true;
    }
    systemRingRef.current = { callId: call.callId, label };
    void notifier.show(notification);
  }, [notifier]);

  useEffect(() => {
    if (incomingCall) syncSystemRing();
  }, [incomingCall, incomingGroupName, incomingCallerName, syncSystemRing]);

  // While a call rings: ringtone, flashing tab title, and the system notification if the user
  // switches away. All of it stops when the ring is answered, declined, missed or hidden.
  useEffect(() => {
    if (!incomingCall || !isAuthenticated) return undefined;
    const { callId } = incomingCall;
    if (soundOn) ringtone.start();

    let titleTimer: ReturnType<typeof setInterval> | null = null;
    let originalTitle: string | null = null;
    if (typeof document !== 'undefined') {
      originalTitle = document.title;
      let flip = false;
      titleTimer = setInterval(() => {
        flip = !flip;
        document.title = flip ? ringDocumentTitle(incomingCall, ringNamesRef.current.groupName) : (originalTitle ?? '');
      }, TITLE_FLASH_MS);
    }

    const onLookAway = () => syncSystemRing();
    if (typeof window !== 'undefined') {
      window.addEventListener('blur', onLookAway);
      document.addEventListener('visibilitychange', onLookAway);
    }

    return () => {
      ringtone.stop();
      if (titleTimer !== null) clearInterval(titleTimer);
      if (originalTitle !== null) document.title = originalTitle;
      if (typeof window !== 'undefined') {
        window.removeEventListener('blur', onLookAway);
        document.removeEventListener('visibilitychange', onLookAway);
      }
      void notifier.close(ringTag(callId));
      if (systemRingRef.current?.callId === callId) systemRingRef.current = null;
    };
  }, [incomingCall, isAuthenticated, notifier, ringtone, soundOn, syncSystemRing]);

  // Browsers only play sound after a click or key press on the page: unlock the ringtone on the first one.
  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const unlock = () => {
      ringtone.unlock();
      window.removeEventListener('pointerdown', unlock, true);
      window.removeEventListener('keydown', unlock, true);
    };
    window.addEventListener('pointerdown', unlock, true);
    window.addEventListener('keydown', unlock, true);
    return () => {
      window.removeEventListener('pointerdown', unlock, true);
      window.removeEventListener('keydown', unlock, true);
    };
  }, [ringtone]);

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
    ringLog.handled(call);
    markNotificationRead(call.notificationId);
    clearRing();
    openCall(call.callId, { autoJoin: true });
  }, [clearRing, markNotificationRead, openCall, ringLog]);

  const declineIncoming = useCallback(async () => {
    const call = incomingRef.current;
    if (!call) {
      return;
    }
    setIncomingBusy(true);
    ringLog.handled(call);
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
  }, [client, clearRing, markNotificationRead, ringLog, showToast]);

  const dismissIncoming = useCallback(() => {
    const call = incomingRef.current;
    if (call) {
      ringLog.handled(call);
    }
    clearRing();
  }, [clearRing, ringLog]);

  // Accept / Decline pressed in the system notification, or a missed-call notification opened.
  useEffect(() => {
    const offAction = notifier.onAction((callId, action) => {
      const ringing = incomingRef.current?.callId === callId;
      if (action === 'accept') {
        if (ringing) acceptIncoming();
        else openCall(callId);
      } else if (action === 'decline') {
        if (ringing) void declineIncoming();
        else client.declineCall(callId).catch(() => undefined);
      }
      // 'open': the service worker already focused the tab, where the ring is on screen.
    });
    const offPath = notifier.onOpenPath((path) => onNavigate(path));
    return () => {
      offAction();
      offPath();
    };
  }, [notifier, acceptIncoming, declineIncoming, openCall, client, onNavigate]);

  const enableRingAlerts = useCallback(async () => {
    ringtone.unlock();
    const result = await notifier.requestPermission();
    setAlertPermission(result);
    if (result !== 'default') {
      dismissRingPrompt();
      setPromptDismissed(true);
    }
    return result;
  }, [notifier, ringtone]);

  const dismissRingAlertsPrompt = useCallback(() => {
    dismissRingPrompt();
    setPromptDismissed(true);
  }, []);

  const setRingSound = useCallback((on: boolean) => {
    setRingSoundOn(on);
    setSoundOnState(on);
  }, []);

  const sendTestAlert = useCallback(async () => {
    ringtone.unlock();
    return notifier.show(buildTestNotification());
  }, [notifier, ringtone]);

  const startCall = useCallback(
    async (groupId: string, type: 'AUDIO' | 'VIDEO', memberIds?: readonly string[] | null) => {
      const call = await client.startCall(groupId, type, memberIds);
      openCall(call.callId, { autoJoin: true });
    },
    [client, openCall],
  );

  const startDirectCall = useCallback(
    async (targetUserId: string, type: 'AUDIO' | 'VIDEO', conversationId?: string | null) => {
      const call = await client.startDirectCall(targetUserId, type, conversationId);
      openCall(call.callId, { autoJoin: true });
    },
    [client, openCall],
  );

  const setCurrentCallId = useCallback(
    (callId: string | null) => {
      currentCallIdRef.current = callId;
      setOnCallScreen(callId !== null);
      if (callId) {
        const ring = incomingRef.current;
        if (ring?.callId === callId) ringLog.handled(ring);
        clearRing(callId);
      }
    },
    [clearRing, ringLog],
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
      startDirectCall,
      openCall,
      setCurrentCallId,
      subscribe,
      subscribeNotifications,
      connected,
      ringAlerts: {
        permission: alertPermission,
        soundOn,
        enable: enableRingAlerts,
        setSoundOn: setRingSound,
        sendTest: sendTestAlert,
      },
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
      startDirectCall,
      openCall,
      setCurrentCallId,
      subscribe,
      subscribeNotifications,
      connected,
      alertPermission,
      soundOn,
      enableRingAlerts,
      setRingSound,
      sendTestAlert,
    ],
  );

  const showPrompt =
    isAuthenticated && !incomingCall && !onCallScreen && alertPermission === 'default' && !promptDismissed;

  return (
    <CallsContext.Provider value={value}>
      {children}
      {showPrompt && (
        <RingAlertsPrompt onEnable={() => void enableRingAlerts()} onDismiss={dismissRingAlertsPrompt} />
      )}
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
