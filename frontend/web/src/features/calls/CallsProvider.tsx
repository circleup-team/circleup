import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useToast } from '../../components/ui/index.ts';
import { isAccessTokenExpiring, useAuth } from '../../shared/auth/index.ts';
import { isFlagOn } from '../../shared/flags/index.ts';
import { createGroupsClient } from '../groups/groupsClient.ts';
import { formatApiErrorMessage } from '../groups/validation.ts';
import { buildDisplayNames, displayNameFor } from './callNames.ts';
import { createCallsClient, resolveCallsApiRoot, type CallsClient } from './callsClient.ts';
import { answeredRing, RingLog } from './ringLog.ts';
import {
  CallsContext,
  requestAutoJoin,
  type CallsContextValue,
  type JoinCallOptions,
} from './callsContext.ts';
import type { CallRoomDisconnect } from './callRoomLogic.ts';
import {
  buildKeepaliveLeaveRequest,
  CallExitGuard,
  deriveCallStatus,
  formatBusyMissedCallMessage,
  isBusyForIncomingCall,
  minimisedEndAction,
  resolveCallBackTarget,
  shouldAutoMinimise,
  shouldEndOnLogout,
  type ActiveCallSession,
  type CallRoomControls,
  type CallRuntimeSnapshot,
  type CallViewMode,
  type EndedCallSummary,
} from './callSessionLogic.ts';
import {
  buildNotificationsSocketUrl,
  callPath,
  CallSignalSocket,
  describeEndReason,
  isRingFresh,
  parseCallSignal,
  resolveNotificationsSocketOverride,
  RING_TIMEOUT_MS,
  type NotificationPayload,
  type WebSocketLike,
} from './callSignals.ts';
import { CallOpeningScreen } from './CallOpeningScreen.tsx';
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
import {
  CallsApiError,
  type CallDto,
  type CallEndReason,
  type CallSignal,
  type IncomingCall,
  type JoinCallResponse,
  type UpdateMediaRequest,
} from './types.ts';

// Lazy-loaded only while a call is active so livekit-client and call UI stay out of the main bundle.
const PersistentCallHost = lazy(() => import('./PersistentCallHost.tsx'));

const ROLES_THAT_MAY_END = new Set(['OWNER', 'ADMIN']);

export interface CallsProviderProps {
  children: ReactNode;
  onNavigate: (path: string) => void;
  /** Current router path; used to auto-minimise full call view on navigation. */
  currentPath?: string;
  /** Test seam; defaults to a client built from the auth context. */
  client?: CallsClient;
  /** Test seam: render with a ring already on screen. */
  initialIncomingCall?: IncomingCall | null;
  /** Set false to skip the notification WebSocket (tests, SSR). */
  enableSocket?: boolean;
  /** Test seam: overrides FEATURE_PERSISTENT_CALL. */
  persistentCalls?: boolean;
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

const INITIAL_RUNTIME: CallRuntimeSnapshot = {
  connectionStatus: 'connecting',
  micOn: true,
  cameraOn: false,
  participantCount: 0,
  backCamera: false,
};

/**
 * Listens for call rings on Group Service's notification stream, shows the incoming-call screen
 * over any page, and (when FEATURE_PERSISTENT_CALL is on) owns the active LiveKit call session so
 * calls stay connected across route changes.
 */
export function CallsProvider({
  children,
  onNavigate,
  currentPath = '',
  client: clientOverride,
  initialIncomingCall = null,
  enableSocket = true,
  persistentCalls: persistentCallsOverride,
  notifier: notifierOverride,
  ringtone: ringtoneOverride,
}: CallsProviderProps) {
  const { authorizedFetch, apiBaseUrl, isAuthenticated, session, refreshSession, user } = useAuth();
  const { showToast } = useToast();
  const persistentCalls = persistentCallsOverride ?? isFlagOn('FEATURE_PERSISTENT_CALL');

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

  // Persistent call state (used when FEATURE_PERSISTENT_CALL is on).
  const [activeSession, setActiveSession] = useState<ActiveCallSession | null>(null);
  const [viewMode, setViewMode] = useState<CallViewMode>('full');
  const [runtime, setRuntime] = useState<CallRuntimeSnapshot>(INITIAL_RUNTIME);
  const [callBusy, setCallBusy] = useState(false);
  const [lastEnded, setLastEnded] = useState<EndedCallSummary | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [exitGuard] = useState(() => new CallExitGuard());
  const controlsRef = useRef<CallRoomControls | null>(null);
  const activeSessionRef = useRef<ActiveCallSession | null>(null);
  const currentPathRef = useRef(currentPath);
  const prevPathRef = useRef<string | null>(currentPath || null);
  const lastAccessTokenRef = useRef<string | null>(session?.accessToken ?? null);
  const prevAuthRef = useRef(isAuthenticated);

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
    if (session?.accessToken) {
      lastAccessTokenRef.current = session.accessToken;
    }
  }, [session]);

  useEffect(() => {
    incomingRef.current = incomingCall;
  }, [incomingCall]);

  useEffect(() => {
    activeSessionRef.current = activeSession;
    if (persistentCalls) {
      currentCallIdRef.current = activeSession?.callId ?? null;
    }
  }, [activeSession, persistentCalls]);

  useEffect(() => {
    currentPathRef.current = currentPath;
  }, [currentPath]);

  // Auto-minimise when navigating away from the active call while in full view.
  useEffect(() => {
    if (!persistentCalls) {
      prevPathRef.current = currentPath;
      return;
    }
    const prev = prevPathRef.current;
    prevPathRef.current = currentPath;
    if (
      shouldAutoMinimise({
        prevPath: prev,
        nextPath: currentPath,
        activeCallId: activeSessionRef.current?.callId ?? null,
        viewMode,
      })
    ) {
      setViewMode('minimised');
    }
  }, [currentPath, persistentCalls, viewMode]);

  // Call timer ticks once a second while a persistent call is active.
  useEffect(() => {
    if (!activeSession) return undefined;
    const tick = () => setNowMs(Date.now());
    tick();
    const timer = setInterval(tick, 1_000);
    return () => clearInterval(timer);
  }, [activeSession]);

  const sendKeepaliveLeave = useCallback(
    (callId: string) => {
      const req = buildKeepaliveLeaveRequest(apiBaseUrl, callId, lastAccessTokenRef.current, 'leave');
      if (!req || typeof fetch !== 'function') return;
      void fetch(req.url, req.init).catch(() => undefined);
    },
    [apiBaseUrl],
  );

  // Send keepalive POST /calls/{id}/leave when the tab or window closes (avoid ghost participants).
  useEffect(() => {
    if (!persistentCalls || !activeSession || typeof window === 'undefined') return undefined;
    const { callId } = activeSession;
    const onPageHide = () => {
      if (!exitGuard.claim(callId)) return;
      sendKeepaliveLeave(callId);
    };
    window.addEventListener('pagehide', onPageHide);
    return () => {
      window.removeEventListener('pagehide', onPageHide);
    };
  }, [activeSession, exitGuard, persistentCalls, sendKeepaliveLeave]);

  // Cleanly end the call on logout or session expiry/revocation.
  useEffect(() => {
    const wasAuth = prevAuthRef.current;
    prevAuthRef.current = isAuthenticated;
    if (!persistentCalls) return;
    const current = activeSessionRef.current;
    if (!shouldEndOnLogout(wasAuth, isAuthenticated, current?.callId ?? null) || !current) {
      if (!isAuthenticated) {
        lastAccessTokenRef.current = null;
      }
      return;
    }
    if (exitGuard.claim(current.callId)) {
      sendKeepaliveLeave(current.callId);
    }
    controlsRef.current?.disconnect();
    controlsRef.current = null;
    activeSessionRef.current = null;
    setActiveSession(null);
    setRuntime(INITIAL_RUNTIME);
    setViewMode('full');
    setLastEnded(null);
    setIncomingCall(null);
    lastAccessTokenRef.current = null;
  }, [exitGuard, isAuthenticated, persistentCalls, sendKeepaliveLeave]);

  const finishActiveSession = useCallback(
    (
      active: ActiveCallSession,
      summary: Omit<EndedCallSummary, 'callId' | 'groupName' | 'backUrl' | 'backLabel' | 'peerId' | 'groupId' | 'memberIds'>,
      toast?: { tone: 'info' | 'warning' | 'danger'; title: string; message: string },
    ) => {
      controlsRef.current?.disconnect();
      controlsRef.current = null;
      activeSessionRef.current = null;
      setActiveSession(null);
      setRuntime(INITIAL_RUNTIME);
      setViewMode('full');
      setLastEnded({
        callId: active.callId,
        groupName: active.groupName,
        backUrl: active.backUrl,
        backLabel: active.backLabel,
        peerId: active.peerId,
        groupId: active.groupId,
        memberIds: active.memberIds,
        ...summary,
      });
      if (toast && currentPathRef.current !== callPath(active.callId)) {
        showToast(toast);
      }
    },
    [showToast],
  );

  const fetchEndedSummary = useCallback(
    async (active: ActiveCallSession, fallbackReason: CallEndReason | null = null) => {
      try {
        const latest = await client.getCall(active.callId);
        const msg = describeEndReason(latest.call.endReason ?? fallbackReason);
        finishActiveSession(
          active,
          { call: latest.call.status === 'ENDED' ? latest.call : null, left: false, message: msg },
          { tone: 'info', title: 'Call ended', message: msg },
        );
      } catch {
        const msg = describeEndReason(fallbackReason);
        finishActiveSession(
          active,
          { call: null, left: false, message: msg },
          { tone: 'info', title: 'Call ended', message: msg },
        );
      }
    },
    [client, finishActiveSession],
  );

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

  // Auto-declines a second incoming call while already in an active call and notifies via toast.
  const handleBusyIncomingCall = useCallback(
    (call: IncomingCall) => {
      markNotificationRead(call.notificationId);
      // Decline immediately so the caller hears busy without waiting on name lookup.
      void client.declineCall(call.callId).catch(() => undefined);

      const lookupNames = async (): Promise<{ callerName: string | null; groupName: string | null }> => {
        if (!call.groupId) {
          try {
            const contacts = await groupsClient.listContacts([call.startedBy]);
            const match = contacts.find((c) => c.userId === call.startedBy);
            return { callerName: match?.displayName ?? null, groupName: null };
          } catch {
            return { callerName: null, groupName: null };
          }
        }
        const [group, members] = await Promise.all([
          groupsClient.getGroup(call.groupId).catch(() => null),
          groupsClient.listGroupMembers(call.groupId).catch(() => []),
        ]);
        const names = buildDisplayNames(members);
        return {
          callerName: names.has(call.startedBy) ? displayNameFor(call.startedBy, names) : null,
          groupName: group?.name ?? null,
        };
      };

      void lookupNames().then(({ callerName, groupName }) => {
        showToast({
          tone: 'info',
          title: 'Missed call',
          message: formatBusyMissedCallMessage(callerName, groupName),
        });
      });
    },
    [client, groupsClient, markNotificationRead, showToast],
  );

  const showRing = useCallback((call: IncomingCall) => {
    if (
      !ringLog.isNew(call) ||
      currentCallIdRef.current === call.callId ||
      activeSessionRef.current?.callId === call.callId ||
      call.startedBy === userIdRef.current ||
      !isRingFresh(call)
    ) {
      return;
    }
    if (persistentCalls && isBusyForIncomingCall(activeSessionRef.current?.callId ?? null, call.callId)) {
      ringLog.handled(call);
      handleBusyIncomingCall(call);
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
  }, [handleBusyIncomingCall, persistentCalls, ringLog]);

  const clearRing = useCallback((callId?: string) => {
    if (callId && incomingRef.current?.callId !== callId) {
      return;
    }
    incomingRef.current = null;
    setIncomingCall(null);
    setIncomingBusy(false);
  }, []);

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
        const active = activeSessionRef.current;
        if (persistentCalls && active && active.callId === signal.callId && exitGuard.claim(signal.callId)) {
          void fetchEndedSummary(active, signal.endReason);
        } else if (wasRinging) {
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
    [clearRing, exitGuard, fetchEndedSummary, persistentCalls, reportMissed, ringLog, showRing, showToast],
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
        .listContacts([incomingCall.startedBy])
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

  const minimise = useCallback(() => {
    if (!activeSessionRef.current) return;
    setViewMode('minimised');
  }, []);

  const maximise = useCallback(() => {
    if (!activeSessionRef.current) return;
    setViewMode('full');
  }, []);

  const handleMinimiseFromOverlay = useCallback(() => {
    const active = activeSessionRef.current;
    if (!active) return;
    setViewMode('minimised');
    if (currentPathRef.current === callPath(active.callId)) {
      onNavigate(active.backUrl);
    }
  }, [onNavigate]);

  const openCall = useCallback(
    (callId: string, options?: { autoJoin?: boolean }) => {
      const active = activeSessionRef.current;
      if (persistentCalls && active) {
        setViewMode('full');
        if (active.callId !== callId) {
          showToast({
            tone: 'info',
            title: 'Already in a call',
            message: 'End your current call before joining another one.',
          });
        }
        return;
      }
      if (options?.autoJoin) {
        requestAutoJoin(callId);
      }
      onNavigate(callPath(callId));
    },
    [onNavigate, persistentCalls, showToast],
  );

  const joinCall = useCallback(
    async (
      callId: string,
      choices: { micOn: boolean; cameraOn: boolean },
      options: JoinCallOptions = {},
    ): Promise<JoinCallResponse> => {
      const existing = activeSessionRef.current;
      if (existing?.callId === callId) {
        setViewMode('full');
        return existing.join;
      }

      const callType = options.details?.call.type;
      const response = await client.joinCall(callId, {
        muted: !choices.micOn,
        ...(callType === 'VIDEO' && !choices.cameraOn ? { videoOn: false } : {}),
      });

      const call: CallDto = response.call;
      const callScope = call.callScope === 'DIRECT' || !call.groupId ? 'DIRECT' : 'GROUP';
      const isDirect = callScope === 'DIRECT';
      const selfId = userIdRef.current;
      const peerId =
        isDirect
          ? call.startedBy === selfId
            ? call.targetUserId ?? null
            : call.startedBy
          : null;
      const groupId = call.groupId ?? null;
      const conversationId = call.conversationId ?? null;
      const { backUrl, backLabel } = resolveCallBackTarget({ groupId, conversationId });
      const parsedStart = Date.parse(call.startedAt);
      const nextSession: ActiveCallSession = {
        callId: call.callId,
        join: response,
        callType: call.type,
        callScope,
        groupId,
        conversationId,
        peerId,
        groupName: options.groupName ?? (isDirect ? 'Direct call' : 'Group call'),
        memberIds: options.memberIds ?? (peerId && selfId ? [selfId, peerId] : []),
        names: options.names ?? new Map(),
        canEnd: options.canEnd ?? (isDirect && selfId !== null && (call.startedBy === selfId || call.targetUserId === selfId)),
        deviceProblems: options.deviceProblems ?? {},
        backUrl,
        backLabel,
        startedAtMs: Number.isFinite(parsedStart) ? parsedStart : Date.now(),
      };

      // Replace any previous session cleanly before mounting the new one.
      if (existing && exitGuard.claim(existing.callId)) {
        controlsRef.current?.disconnect();
        controlsRef.current = null;
        void client.leaveCall(existing.callId).catch(() => undefined);
      }

      exitGuard.reset(call.callId);
      activeSessionRef.current = nextSession;
      setLastEnded(null);
      setRuntime({
        connectionStatus: 'connecting',
        micOn: !response.participant.muted,
        cameraOn: call.type === 'VIDEO' && response.participant.videoOn,
        participantCount: 1,
        backCamera: false,
      });
      setActiveSession(nextSession);
      setViewMode('full');
      setNowMs(Date.now());
      const ring = incomingRef.current;
      if (ring?.callId === call.callId) ringLog.handled(ring);
      clearRing(call.callId);

      // Best-effort lookup of name/permissions if the caller didn't supply them.
      if (!options.groupName) {
        if (groupId) {
          void Promise.all([
            groupsClient.getGroup(groupId).catch(() => null),
            groupsClient.listGroupMembers(groupId).catch(() => []),
          ]).then(([group, members]) => {
            if (activeSessionRef.current?.callId !== call.callId) return;
            const myRole = members.find((m) => m.userId === selfId)?.role;
            const names = buildDisplayNames(
              members,
              sessionRef.current?.user ? { id: sessionRef.current.user.id, name: sessionRef.current.user.name } : null,
            );
            setActiveSession((prev) =>
              prev?.callId === call.callId
                ? {
                    ...prev,
                    groupName: group?.name ?? prev.groupName,
                    memberIds: members.length > 0 ? members.map((m) => m.userId) : prev.memberIds,
                    names: names.size > 0 ? names : prev.names,
                    canEnd: Boolean(
                      selfId &&
                        (call.startedBy === selfId ||
                          group?.ownerId === selfId ||
                          (myRole && ROLES_THAT_MAY_END.has(myRole))),
                    ),
                  }
                : prev,
            );
          });
        } else if (peerId) {
          void groupsClient
            .listContacts([peerId])
            .then((contacts) => {
              const match = contacts.find((c) => c.userId === peerId);
              if (!match || activeSessionRef.current?.callId !== call.callId) return;
              setActiveSession((prev) => {
                if (prev?.callId !== call.callId) return prev;
                const nextNames = new Map(prev.names);
                nextNames.set(peerId, match.displayName);
                return { ...prev, groupName: match.displayName, names: nextNames };
              });
            })
            .catch(() => undefined);
        }
      }

      return response;
    },
    [clearRing, client, exitGuard, groupsClient, ringLog],
  );

  const endCall = useCallback(async () => {
    const active = activeSessionRef.current;
    if (!active || !exitGuard.claim(active.callId)) return;
    setCallBusy(true);
    controlsRef.current?.disconnect();
    controlsRef.current = null;
    try {
      const after = await client.leaveCall(active.callId);
      if (after.status === 'ENDED') {
        const msg = 'You were the last one in the call, so it ended.';
        finishActiveSession(active, { call: after, left: false, message: msg }, { tone: 'info', title: 'Call ended', message: msg });
      } else {
        finishActiveSession(active, { call: after, left: true, message: null });
      }
    } catch (err) {
      if (err instanceof CallsApiError && err.status === 409) {
        await fetchEndedSummary(active);
      } else {
        finishActiveSession(
          active,
          { call: null, left: true, message: null },
          { tone: 'warning', title: 'Left the call', message: formatApiErrorMessage(err, 'Unable to leave the call.') },
        );
      }
    } finally {
      setCallBusy(false);
    }
  }, [client, exitGuard, fetchEndedSummary, finishActiveSession]);

  const endCallForEveryone = useCallback(async () => {
    const active = activeSessionRef.current;
    if (!active || !exitGuard.claim(active.callId)) return;
    setCallBusy(true);
    try {
      const ended = await client.endCall(active.callId);
      const msg = 'You ended the call for everyone.';
      finishActiveSession(active, { call: ended, left: false, message: msg }, { tone: 'info', title: 'Call ended', message: msg });
    } catch (err) {
      exitGuard.reset(active.callId);
      showToast({
        tone: 'danger',
        title: 'Could not end the call',
        message: formatApiErrorMessage(err, 'Unable to end the call.'),
      });
    } finally {
      setCallBusy(false);
    }
  }, [client, exitGuard, finishActiveSession, showToast]);

  const endCallFromMinimised = useCallback(() => {
    const active = activeSessionRef.current;
    if (!active) return;
    // Decision 2: DIRECT (1:1) ends for both (/end); GROUP leaves (/leave).
    if (minimisedEndAction(active.callScope) === 'end') {
      void endCallForEveryone();
    } else {
      void endCall();
    }
  }, [endCall, endCallForEveryone]);

  const handleRoomDisconnected = useCallback(
    (why: CallRoomDisconnect) => {
      const active = activeSessionRef.current;
      if (!active || why === 'client' || !exitGuard.claim(active.callId)) {
        return;
      }
      if (why === 'room-closed') {
        void fetchEndedSummary(active);
      } else if (why === 'removed') {
        const msg = 'You were removed from the call, or joined it from another tab.';
        finishActiveSession(active, { call: null, left: true, message: msg }, { tone: 'info', title: 'Left the call', message: msg });
      } else {
        const msg = 'The connection to the call was lost.';
        finishActiveSession(active, { call: null, left: true, message: msg }, { tone: 'warning', title: 'Call disconnected', message: msg });
      }
    },
    [exitGuard, fetchEndedSummary, finishActiveSession],
  );

  const handleMediaChange = useCallback(
    (request: UpdateMediaRequest) => {
      const active = activeSessionRef.current;
      if (!active) return;
      client.updateMedia(active.callId, request).catch((err) => {
        if (err instanceof CallsApiError && err.status === 403) {
          showToast({ tone: 'warning', title: 'Camera not allowed', message: err.message });
        }
      });
    },
    [client, showToast],
  );

  const handleDeviceError = useCallback(
    (message: string) => showToast({ tone: 'warning', title: 'Device problem', message }),
    [showToast],
  );

  const handleRingError = useCallback(
    (err: unknown) =>
      showToast({ tone: 'danger', title: 'Could not ring', message: formatApiErrorMessage(err, 'Unable to ring them.') }),
    [showToast],
  );

  const toggleMic = useCallback(async () => {
    await controlsRef.current?.toggleMic();
  }, []);

  const toggleCamera = useCallback(async () => {
    await controlsRef.current?.toggleCamera();
  }, []);

  const switchCamera = useCallback(async () => {
    await controlsRef.current?.switchCamera();
  }, []);

  const clearEnded = useCallback((callId?: string) => {
    setLastEnded((prev) => (!prev ? null : !callId || prev.callId === callId ? null : prev));
  }, []);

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
      if (persistentCalls && activeSessionRef.current) {
        setViewMode('full');
        return;
      }
      const call = await client.startCall(groupId, type, memberIds);
      openCall(call.callId, { autoJoin: true });
    },
    [client, openCall, persistentCalls],
  );

  const startDirectCall = useCallback(
    async (targetUserId: string, type: 'AUDIO' | 'VIDEO', conversationId?: string | null) => {
      if (persistentCalls && activeSessionRef.current) {
        setViewMode('full');
        return;
      }
      const call = await client.startDirectCall(targetUserId, type, conversationId);
      openCall(call.callId, { autoJoin: true });
    },
    [client, openCall, persistentCalls],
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

  const callStatus = deriveCallStatus({
    hasSession: activeSession !== null,
    sessionCallStatus: activeSession?.join.call.status,
    connectionStatus: runtime.connectionStatus,
    hasIncoming: incomingCall !== null,
    hasEnded: lastEnded !== null,
  });
  const elapsedMs = activeSession ? Math.max(0, nowMs - activeSession.startedAtMs) : 0;
  const reconnecting = activeSession !== null && runtime.connectionStatus === 'reconnecting';

  const value = useMemo<CallsContextValue>(
    () => ({
      client,
      persistentCalls,
      incomingCall,
      incomingGroupName,
      incomingCallerName,
      incomingBusy,
      acceptIncoming,
      acceptCall: acceptIncoming,
      declineIncoming,
      declineCall: declineIncoming,
      dismissIncoming,
      startCall,
      startDirectCall,
      joinCall,
      endCall,
      endCallForEveryone,
      activeSession,
      callStatus,
      viewMode,
      micOn: runtime.micOn,
      cameraOn: runtime.cameraOn,
      participantCount: runtime.participantCount,
      reconnecting,
      elapsedMs,
      callBusy,
      lastEnded,
      clearEnded,
      toggleMic,
      toggleCamera,
      switchCamera,
      minimise,
      maximise,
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
      persistentCalls,
      incomingCall,
      incomingGroupName,
      incomingCallerName,
      incomingBusy,
      acceptIncoming,
      declineIncoming,
      dismissIncoming,
      startCall,
      startDirectCall,
      joinCall,
      endCall,
      endCallForEveryone,
      activeSession,
      callStatus,
      viewMode,
      runtime.micOn,
      runtime.cameraOn,
      runtime.participantCount,
      reconnecting,
      elapsedMs,
      callBusy,
      lastEnded,
      clearEnded,
      toggleMic,
      toggleCamera,
      switchCamera,
      minimise,
      maximise,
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
    isAuthenticated &&
    !incomingCall &&
    !onCallScreen &&
    !activeSession &&
    alertPermission === 'default' &&
    !promptDismissed;

  const incomingNode =
    incomingCall && isAuthenticated ? (
      <IncomingCallScreen
        call={incomingCall}
        groupName={incomingGroupName}
        callerName={incomingCallerName}
        busy={incomingBusy}
        onAccept={acceptIncoming}
        onDecline={() => void declineIncoming()}
        onDismiss={dismissIncoming}
      />
    ) : null;

  return (
    <CallsContext.Provider value={value}>
      {children}
      {showPrompt && (
        <RingAlertsPrompt onEnable={() => void enableRingAlerts()} onDismiss={dismissRingAlertsPrompt} />
      )}
      {persistentCalls && activeSession && isAuthenticated && user && (
        <Suspense fallback={viewMode === 'full' ? <CallOpeningScreen /> : null}>
          <PersistentCallHost
            key={`${activeSession.callId}:${activeSession.join.token}`}
            session={activeSession}
            selfId={user.id}
            viewMode={viewMode}
            busy={callBusy}
            elapsedMs={elapsedMs}
            client={client}
            controlsRef={controlsRef}
            onSnapshot={setRuntime}
            onDisconnected={handleRoomDisconnected}
            onMediaChange={handleMediaChange}
            onDeviceError={handleDeviceError}
            onRingError={handleRingError}
            onMinimise={handleMinimiseFromOverlay}
            onMaximise={maximise}
            onLeave={() => void endCall()}
            onEnd={() => void endCallForEveryone()}
            onEndFromMinimised={endCallFromMinimised}
          />
        </Suspense>
      )}
      {incomingNode && (typeof document === 'undefined' ? incomingNode : createPortal(incomingNode, document.body))}
    </CallsContext.Provider>
  );
}
