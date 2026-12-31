import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Badge, Button, Card, EmptyState, Icon, Spinner, useToast } from '../../components/ui/index.ts';
import { useAuth } from '../../shared/auth/index.ts';
import { createGroupsClient } from '../groups/groupsClient.ts';
import type { GroupDto, GroupMemberDto } from '../groups/types.ts';
import { formatApiErrorMessage } from '../groups/validation.ts';
import { buildDisplayNames } from './callNames.ts';
import { askForDevices, willAskForDevices, type DeviceKind, type DeviceProblems } from './callDevices.ts';
import type { CallRoomDisconnect } from './callRoomLogic.ts';
import { callAgainIds } from './callPeople.ts';
import { clearAutoJoin, hasAutoJoin, onAutoJoin, useCalls } from './callsContext.ts';
import { describeEndReason, formatCallDuration } from './callSignals.ts';
import {
  CallsApiError,
  type CallDetailsDto,
  type CallDto,
  type CallEndReason,
  type JoinCallResponse,
  type UpdateMediaRequest,
} from './types.ts';
import './calls.css';

const CallRoom = lazy(() => import('./CallRoom.tsx'));

export interface CallPageProps {
  callId: string;
  onNavigate: (path: string) => void;
}

type Phase = 'loading' | 'prejoin' | 'permission' | 'joining' | 'in-call' | 'left' | 'ended' | 'error';

/** Group roles, besides the caller, that Call Service lets end a call for everyone. */
const ROLES_THAT_MAY_END = new Set(['OWNER', 'ADMIN']);

/**
 * Call screen (FR-CALL-03 to FR-CALL-07): loads the call, joins it through Call Service and
 * connects to its LiveKit room. When FEATURE_PERSISTENT_CALL is on, CallsProvider owns the LiveKit
 * session so navigating away minimises the call instead of leaving it.
 */
export function CallPage({ callId, onNavigate }: CallPageProps) {
  const calls = useCalls();
  const {
    client,
    persistentCalls,
    activeSession,
    lastEnded,
    clearEnded,
    joinCall,
    maximise,
    setCurrentCallId,
    subscribe,
    startCall,
    startDirectCall,
  } = calls;
  const { user, authorizedFetch, apiBaseUrl } = useAuth();
  const { showToast } = useToast();
  const groupsClient = useMemo(() => createGroupsClient(authorizedFetch, apiBaseUrl), [authorizedFetch, apiBaseUrl]);

  const [autoJoin] = useState(() => hasAutoJoin(callId));
  const [phase, setPhase] = useState<Phase>('loading');
  const [details, setDetails] = useState<CallDetailsDto | null>(null);
  const [group, setGroup] = useState<GroupDto | null>(null);
  const [members, setMembers] = useState<GroupMemberDto[]>([]);
  const [directPeerName, setDirectPeerName] = useState<string | null>(null);
  const [join, setJoin] = useState<JoinCallResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [micOn, setMicOn] = useState(true);
  const [cameraOn, setCameraOn] = useState(true);
  const [endedCall, setEndedCall] = useState<CallDto | null>(null);
  const [endMessage, setEndMessage] = useState<string | null>(null);

  const [deviceProblems, setDeviceProblems] = useState<DeviceProblems>({});
  const [askingFor, setAskingFor] = useState<readonly DeviceKind[]>([]);
  const skipAskingRef = useRef<() => void>(() => undefined);
  const onPageRef = useRef(true);
  useEffect(() => {
    onPageRef.current = true;
    return () => {
      onPageRef.current = false;
    };
  }, []);

  const joinedRef = useRef(false);
  const phaseRef = useRef<Phase>('loading');
  useEffect(() => {
    phaseRef.current = phase;
  }, [phase]);

  const isOwnedActive = persistentCalls && activeSession?.callId === callId;
  const providerEnded = persistentCalls && !activeSession && lastEnded?.callId === callId ? lastEnded : null;

  const call = (isOwnedActive ? activeSession.join.call : null) ?? join?.call ?? details?.call ?? null;
  const groupId = call?.groupId ?? null;
  const isDirectCall = Boolean(call && (call.callScope === 'DIRECT' || !call.groupId));
  const peerId =
    isDirectCall && call
      ? call.startedBy === user?.id
        ? call.targetUserId ?? null
        : call.startedBy
      : null;

  const groupName = groupId ? (group?.name ?? 'Group call') : (directPeerName ?? 'Direct call');
  const names = useMemo(() => {
    const map = new Map(buildDisplayNames(members, user ? { id: user.id, name: user.name } : null));
    if (peerId && directPeerName && !map.has(peerId)) {
      map.set(peerId, directPeerName);
    }
    return map;
  }, [members, user, peerId, directPeerName]);
  const memberIds = useMemo(
    () => (peerId && user ? [user.id, peerId] : members.map((member) => member.userId)),
    [members, peerId, user],
  );
  const myRole = members.find((m) => m.userId === user?.id)?.role;
  const canEnd = Boolean(
    call &&
      user &&
      (isDirectCall
        ? call.startedBy === user.id || call.targetUserId === user.id
        : call.startedBy === user.id || group?.ownerId === user.id || (myRole && ROLES_THAT_MAY_END.has(myRole))),
  );

  // Refs so doJoin passes freshly resolved metadata into CallsProvider without re-creating callbacks.
  const joinMetaRef = useRef({ groupName, names, memberIds, canEnd, details });
  useEffect(() => {
    joinMetaRef.current = { groupName, names, memberIds, canEnd, details };
  }, [canEnd, details, groupName, memberIds, names]);

  const showEnded = useCallback((ended: CallDto | null, message?: string) => {
    joinedRef.current = false;
    setJoin(null);
    setEndedCall(ended);
    setEndMessage(message ?? null);
    setPhase('ended');
  }, []);

  const refreshEnded = useCallback(
    async (fallbackReason: CallEndReason | null = null) => {
      try {
        const latest = await client.getCall(callId);
        setDetails(latest);
        showEnded(latest.call.status === 'ENDED' ? latest.call : null, describeEndReason(latest.call.endReason ?? fallbackReason));
      } catch {
        showEnded(null, describeEndReason(fallbackReason));
      }
    },
    [callId, client, showEnded],
  );

  const doJoin = useCallback(
    async (
      choices: { micOn: boolean; cameraOn: boolean },
      callType: CallDto['type'] | undefined,
      loadedDetails?: CallDetailsDto | null,
    ) => {
      setError(null);
      const wantsCamera = callType === 'VIDEO' && choices.cameraOn;
      const devices: DeviceKind[] = [
        ...(choices.micOn ? ['microphone' as const] : []),
        ...(wantsCamera ? ['camera' as const] : []),
      ];
      // Ask before joining, so nobody waits for a picture that the browser is still asking about.
      let problems: DeviceProblems | 'skipped' = {};
      if (await willAskForDevices(devices)) {
        setAskingFor(devices);
        setPhase('permission');
        const skipped = new Promise<'skipped'>((resolve) => {
          skipAskingRef.current = () => resolve('skipped');
        });
        problems = await Promise.race([askForDevices(devices), skipped]);
      } else {
        problems = await askForDevices(devices);
      }
      if (!onPageRef.current || phaseRef.current === 'ended') return;
      const works = (device: DeviceKind) => devices.includes(device) && problems !== 'skipped' && !problems[device];
      const resolvedProblems = problems === 'skipped' ? {} : problems;
      setDeviceProblems(resolvedProblems);
      setPhase('joining');
      try {
        if (persistentCalls) {
          clearEnded(callId);
          const meta = joinMetaRef.current;
          const activeDetails = loadedDetails ?? meta.details;
          const isDirect = Boolean(activeDetails?.call && (activeDetails.call.callScope === 'DIRECT' || !activeDetails.call.groupId));
          const fallbackName = activeDetails?.call.groupId ? meta.groupName : (isDirect ? meta.groupName : undefined);
          await joinCall(
            callId,
            {
              micOn: works('microphone'),
              cameraOn: callType === 'VIDEO' ? works('camera') : false,
            },
            {
              details: activeDetails,
              groupName: fallbackName !== 'Group call' && fallbackName !== 'Direct call' ? fallbackName : undefined,
              memberIds: meta.memberIds.length > 0 ? meta.memberIds : undefined,
              names: meta.names.size > 0 ? meta.names : undefined,
              canEnd: meta.canEnd || undefined,
              deviceProblems: resolvedProblems,
            },
          );
          setPhase('in-call');
          return;
        }
        const response = await client.joinCall(callId, {
          muted: !works('microphone'),
          // Leave videoOn out to let Call Service turn the camera on when video is allowed.
          ...(callType === 'VIDEO' && !works('camera') ? { videoOn: false } : {}),
        });
        joinedRef.current = true;
        setJoin(response);
        setPhase('in-call');
      } catch (err) {
        if (err instanceof CallsApiError && err.status === 409 && /ended/i.test(err.message)) {
          await refreshEnded();
          return;
        }
        setError(formatApiErrorMessage(err, 'Unable to join the call.'));
        setPhase('error');
      }
    },
    [callId, clearEnded, client, joinCall, persistentCalls, refreshEnded],
  );

  // Load the call, then join straight away when the user came from Accept / Start / Join.
  useEffect(() => {
    if (isOwnedActive || providerEnded) {
      clearAutoJoin(callId);
      return undefined;
    }
    let cancelled = false;
    clearAutoJoin(callId);
    (async () => {
      try {
        const loaded = await client.getCall(callId);
        if (cancelled) return;
        setDetails(loaded);
        if (loaded.call.status === 'ENDED') {
          showEnded(loaded.call);
          return;
        }
        setCameraOn(loaded.call.type === 'VIDEO');
        if (autoJoin) {
          await doJoin({ micOn: true, cameraOn: loaded.call.type === 'VIDEO' }, loaded.call.type, loaded);
        } else {
          setPhase('prejoin');
        }
      } catch (err) {
        if (!cancelled) {
          setError(formatApiErrorMessage(err, 'Unable to load the call.'));
          setPhase('error');
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [autoJoin, callId, client, doJoin, isOwnedActive, providerEnded, showEnded]);

  // Group name and member names for the tiles; or peer display name for a 1:1 call.
  useEffect(() => {
    if (!groupId) {
      if (!isDirectCall || !peerId) return;
      let cancelled = false;
      groupsClient
        .listContacts([peerId])
        .then((contacts) => {
          if (cancelled) return;
          const match = contacts.find((c) => c.userId === peerId);
          if (match) setDirectPeerName(match.displayName);
        })
        .catch(() => undefined);
      return () => {
        cancelled = true;
      };
    }
    let cancelled = false;
    groupsClient
      .getGroup(groupId)
      .then((g) => {
        if (!cancelled) setGroup(g);
      })
      .catch(() => undefined);
    groupsClient
      .listGroupMembers(groupId)
      .then((m) => {
        if (!cancelled) setMembers(m);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [groupId, isDirectCall, peerId, groupsClient]);

  // No rings for the call on screen, unless the user left it and is rung again (legacy mode only).
  const away = phase === 'left' || phase === 'error';
  useEffect(() => {
    if (persistentCalls || away) return undefined;
    setCurrentCallId(callId);
    return () => setCurrentCallId(null);
  }, [away, callId, persistentCalls, setCurrentCallId]);

  // Such a ring is answered on this page, which is open already.
  useEffect(
    () =>
      onAutoJoin((answered) => {
        if (answered !== callId) return;
        if (persistentCalls) {
          if (activeSession?.callId === callId) {
            clearAutoJoin(callId);
            maximise();
            return;
          }
          if (!providerEnded && phaseRef.current !== 'left' && phaseRef.current !== 'error') return;
        } else if (phaseRef.current !== 'left' && phaseRef.current !== 'error') {
          return;
        }
        clearAutoJoin(callId);
        void doJoin({ micOn, cameraOn }, call?.type);
      }),
    [activeSession?.callId, call?.type, callId, cameraOn, doJoin, maximise, micOn, persistentCalls, providerEnded],
  );

  // Legacy mode only: leave the call when the page goes away. In persistent mode CallsProvider
  // handles pagehide keepalive leave and navigation keeps the call connected.
  useEffect(() => {
    if (persistentCalls) return undefined;
    const leaveOnPageHide = () => {
      if (joinedRef.current) {
        joinedRef.current = false;
        client.leaveCall(callId, { keepalive: true }).catch(() => undefined);
      }
    };
    window.addEventListener('pagehide', leaveOnPageHide);
    return () => {
      window.removeEventListener('pagehide', leaveOnPageHide);
      if (joinedRef.current) {
        joinedRef.current = false;
        client.leaveCall(callId).catch(() => undefined);
      }
    };
  }, [callId, client, persistentCalls]);

  // The call ended elsewhere (caller ended it, max duration, everyone declined).
  useEffect(
    () =>
      subscribe((signal) => {
        if (persistentCalls) return;
        if (signal.kind === 'ended' && signal.callId === callId && phaseRef.current !== 'ended') {
          void refreshEnded(signal.endReason);
        }
      }),
    [callId, persistentCalls, refreshEnded, subscribe],
  );

  const handleLeave = useCallback(async () => {
    setBusy(true);
    try {
      joinedRef.current = false;
      const after = await client.leaveCall(callId);
      setJoin(null);
      if (after.status === 'ENDED') {
        showEnded(after, 'You were the last one in the call, so it ended.');
      } else {
        setEndedCall(after);
        setPhase('left');
      }
    } catch (err) {
      setJoin(null);
      if (err instanceof CallsApiError && err.status === 409) {
        await refreshEnded();
      } else {
        setPhase('left');
        showToast({ tone: 'warning', title: 'Left the call', message: formatApiErrorMessage(err, 'Unable to leave the call.') });
      }
    } finally {
      setBusy(false);
    }
  }, [callId, client, refreshEnded, showEnded, showToast]);

  const handleEnd = useCallback(async () => {
    setBusy(true);
    try {
      const ended = await client.endCall(callId);
      showEnded(ended, 'You ended the call for everyone.');
    } catch (err) {
      showToast({ tone: 'danger', title: 'Could not end the call', message: formatApiErrorMessage(err, 'Unable to end the call.') });
    } finally {
      setBusy(false);
    }
  }, [callId, client, showEnded, showToast]);

  const handleDisconnected = useCallback(
    (why: CallRoomDisconnect) => {
      if (phaseRef.current !== 'in-call' || why === 'client') {
        return;
      }
      if (why === 'room-closed') {
        void refreshEnded();
      } else if (why === 'removed') {
        joinedRef.current = false;
        setJoin(null);
        setPhase('left');
        setEndMessage('You were removed from the call, or joined it from another tab.');
      } else {
        setJoin(null);
        setError('The connection to the call was lost.');
        setPhase('error');
      }
    },
    [refreshEnded],
  );

  const handleRingError = useCallback(
    (err: unknown) =>
      showToast({ tone: 'danger', title: 'Could not ring', message: formatApiErrorMessage(err, 'Unable to ring them.') }),
    [showToast],
  );

  const callAgain = async (again: CallDto) => {
    setBusy(true);
    try {
      if (again.groupId) {
        const memberIds = members.map((member) => member.userId);
        await startCall(again.groupId, again.type, callAgainIds(details?.away, memberIds, again.startedBy));
      } else if (peerId) {
        await startDirectCall(peerId, again.type, again.conversationId);
      }
    } catch (err) {
      showToast({ tone: 'danger', title: 'Could not start call', message: formatApiErrorMessage(err, 'Unable to start the call.') });
    } finally {
      setBusy(false);
    }
  };

  const handleMediaChange = useCallback(
    (request: UpdateMediaRequest) => {
      client.updateMedia(callId, request).catch((err) => {
        if (err instanceof CallsApiError && err.status === 403) {
          showToast({ tone: 'warning', title: 'Camera not allowed', message: err.message });
        }
      });
    },
    [callId, client, showToast],
  );

  const handleDeviceError = useCallback(
    (message: string) => showToast({ tone: 'warning', title: 'Device problem', message }),
    [showToast],
  );

  const backToGroup = () =>
    onNavigate(groupId ? `/groups/${encodeURIComponent(groupId)}` : '/calls');
  const backLabel = groupId ? 'Back to group' : 'Back to calls';

  if (isOwnedActive) {
    return (
      <Card title={activeSession.groupName}>
        <EmptyState
          icon={<Icon name={activeSession.callType === 'VIDEO' ? 'video' : 'phone'} size={34} />}
          title="Call in progress"
          description="Your call is still connected. Return to the call screen to view everyone and controls."
          action={
            <div className="cu-call-actions-row">
              <Button variant="secondary" size="sm" onClick={() => onNavigate(activeSession.backUrl)}>
                {activeSession.backLabel}
              </Button>
              <Button variant="primary" size="sm" onClick={maximise}>
                Return to call
              </Button>
            </div>
          }
        />
      </Card>
    );
  }

  if (providerEnded) {
    const ended = providerEnded.call;
    const unanswered =
      !providerEnded.left &&
      ended?.startedBy === user?.id &&
      (ended?.endReason === 'NO_ANSWER' || ended?.endReason === 'EVERYONE_DECLINED');
    return (
      <CallEndedView
        call={ended}
        groupName={providerEnded.groupName}
        backLabel={providerEnded.backLabel}
        left={providerEnded.left}
        message={providerEnded.message}
        onBack={() => {
          clearEnded(callId);
          onNavigate(providerEnded.backUrl);
        }}
        busy={busy}
        onCallAgain={ended && unanswered ? () => void callAgain(ended) : undefined}
        onRejoin={providerEnded.left && ended ? () => void doJoin({ micOn, cameraOn }, ended.type) : undefined}
      />
    );
  }

  if (phase === 'permission') {
    return <CallPermissionView groupName={groupName} devices={askingFor} onSkip={() => skipAskingRef.current()} />;
  }

  if (phase === 'loading' || phase === 'joining') {
    return (
      <Card>
        <Spinner size="md" label={phase === 'joining' ? 'Joining the call...' : 'Loading call...'} />
      </Card>
    );
  }

  if (phase === 'error') {
    return (
      <Card title="Call unavailable" actions={<Button variant="secondary" size="sm" onClick={backToGroup}>{backLabel}</Button>}>
        <Alert tone="danger" title="Could not open the call">
          {error ?? 'Something went wrong.'}
        </Alert>
        {call && call.status !== 'ENDED' && (
          <div className="cu-call-actions-row">
            <Button variant="primary" onClick={() => void doJoin({ micOn, cameraOn }, call.type)}>
              Try again
            </Button>
          </div>
        )}
      </Card>
    );
  }

  if (phase === 'ended' || phase === 'left') {
    const ended = endedCall ?? call;
    const unanswered =
      phase === 'ended' &&
      ended?.startedBy === user?.id &&
      (ended?.endReason === 'NO_ANSWER' || ended?.endReason === 'EVERYONE_DECLINED');
    return (
      <CallEndedView
        call={ended}
        groupName={groupName}
        backLabel={backLabel}
        left={phase === 'left'}
        message={endMessage}
        onBack={backToGroup}
        busy={busy}
        onCallAgain={ended && unanswered ? () => void callAgain(ended) : undefined}
        onRejoin={phase === 'left' && call ? () => void doJoin({ micOn, cameraOn }, call.type) : undefined}
      />
    );
  }

  if (phase === 'prejoin' && details) {
    return (
      <CallPreJoinView
        details={details}
        groupName={groupName}
        backLabel={backLabel}
        micOn={micOn}
        cameraOn={cameraOn}
        onToggleMic={() => setMicOn((v) => !v)}
        onToggleCamera={() => setCameraOn((v) => !v)}
        onJoin={() => void doJoin({ micOn, cameraOn }, details.call.type)}
        onBack={backToGroup}
      />
    );
  }

  if (phase === 'in-call' && join && user) {
    return (
      <Suspense
        fallback={
          <Card>
            <Spinner size="md" label="Connecting to the call..." />
          </Card>
        }
      >
        <CallRoom
          join={join}
          callType={join.call.type}
          groupName={groupName}
          selfId={user.id}
          names={names}
          canEnd={canEnd}
          busy={busy}
          onLeave={() => void handleLeave()}
          onEnd={() => void handleEnd()}
          onDisconnected={handleDisconnected}
          onMediaChange={handleMediaChange}
          onDeviceError={handleDeviceError}
          deviceProblems={deviceProblems}
          client={client}
          memberIds={memberIds}
          onRingError={handleRingError}
        />
      </Suspense>
    );
  }

  return null;
}

export interface CallPermissionViewProps {
  groupName: string;
  devices: readonly DeviceKind[];
  onSkip: () => void;
}

/** Shown while the browser asks for the camera and microphone: why, and which answer to give. */
export function CallPermissionView({ groupName, devices, onSkip }: CallPermissionViewProps) {
  const camera = devices.includes('camera');
  const microphone = devices.includes('microphone');
  const what = [camera && 'camera', microphone && 'microphone'].filter(Boolean).join(' and ');
  const why = [camera && 'see', microphone && 'hear'].filter(Boolean).join(' and ');
  return (
    <Card title={groupName}>
      <EmptyState
        icon={<Icon name={camera ? 'video' : 'mic'} size={34} />}
        title={`Allow your ${what}`}
        description={`Your browser is asking to use your ${what}. Choose Allow so the others can ${why} you. They are used only while you are in the call.`}
        action={
          <Button variant="secondary" size="sm" onClick={onSkip}>
            Join without {camera && microphone ? 'them' : 'it'}
          </Button>
        }
      />
    </Card>
  );
}

export interface CallPreJoinViewProps {
  details: CallDetailsDto;
  groupName: string;
  backLabel?: string;
  micOn: boolean;
  cameraOn: boolean;
  onToggleMic: () => void;
  onToggleCamera: () => void;
  onJoin: () => void;
  onBack: () => void;
}

/** Before joining: who is in the call, and whether to start with the mic and camera on. */
export function CallPreJoinView({
  details,
  groupName,
  backLabel = 'Back to group',
  micOn,
  cameraOn,
  onToggleMic,
  onToggleCamera,
  onJoin,
  onBack,
}: CallPreJoinViewProps) {
  const isVideo = details.call.type === 'VIDEO';
  const inCall = details.participants.length;
  return (
    <Card
      title={groupName}
      subtitle={`${isVideo ? 'Video' : 'Audio'} call · ${inCall} ${inCall === 1 ? 'person' : 'people'} in the call`}
      actions={<Badge tone={details.call.status === 'RINGING' ? 'accent' : 'success'}>{details.call.status === 'RINGING' ? 'Ringing' : 'Live'}</Badge>}
    >
      <div className="cu-call-prejoin">
        <div className="cu-call-prejoin-toggles" role="group" aria-label="Join with">
          <button
            type="button"
            className={`cu-call-toggle${micOn ? ' cu-call-toggle-on' : ''}`}
            aria-pressed={micOn}
            onClick={onToggleMic}
          >
            {micOn ? 'Microphone on' : 'Microphone off'}
          </button>
          {isVideo && (
            <button
              type="button"
              className={`cu-call-toggle${cameraOn ? ' cu-call-toggle-on' : ''}`}
              aria-pressed={cameraOn}
              onClick={onToggleCamera}
            >
              {cameraOn ? 'Camera on' : 'Camera off'}
            </button>
          )}
        </div>
        <div className="cu-call-actions-row">
          <Button variant="secondary" onClick={onBack}>
            {backLabel}
          </Button>
          <Button variant="primary" onClick={onJoin}>
            Join call
          </Button>
        </div>
      </div>
    </Card>
  );
}

export interface CallEndedViewProps {
  call: CallDto | null;
  groupName: string;
  backLabel?: string;
  left?: boolean;
  message?: string | null;
  onBack: () => void;
  onRejoin?: () => void;
  /** Offered to the caller when nobody answered. */
  onCallAgain?: () => void;
  busy?: boolean;
}

/** After the call: why it ended and how long it lasted, or that you left it. */
export function CallEndedView({
  call,
  groupName,
  backLabel = 'Back to group',
  left = false,
  message,
  onBack,
  onRejoin,
  onCallAgain,
  busy = false,
}: CallEndedViewProps) {
  const startedMs = call ? Date.parse(call.startedAt) : Number.NaN;
  const endedMs = call?.endedAt ? Date.parse(call.endedAt) : Number.NaN;
  const duration =
    Number.isFinite(startedMs) && Number.isFinite(endedMs) ? formatCallDuration(endedMs - startedMs) : null;
  const ended = !left || call?.status === 'ENDED';
  const description =
    message ??
    (ended ? describeEndReason(call?.endReason) : 'You left the call. It is still going for the others.');

  return (
    <Card title={groupName}>
      <EmptyState
        icon={<Icon name={ended ? 'phone' : 'leave'} size={24} />}
        title={ended ? 'Call ended' : 'You left the call'}
        description={duration && ended ? `${description} Duration ${duration}.` : description}
        action={
          <div className="cu-call-actions-row">
            <Button variant="secondary" size="sm" onClick={onBack}>
              {backLabel}
            </Button>
            {onCallAgain && (
              <Button variant="primary" size="sm" loading={busy} onClick={onCallAgain}>
                Call again
              </Button>
            )}
            {onRejoin && !ended && (
              <Button variant="primary" size="sm" onClick={onRejoin}>
                Rejoin
              </Button>
            )}
          </div>
        }
      />
    </Card>
  );
}
