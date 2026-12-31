import {
  ConnectionStateToast,
  ControlBar,
  LayoutContextProvider,
  LiveKitRoom,
  RoomAudioRenderer,
  StartAudio,
  useLocalParticipant,
  useParticipants,
  useConnectionState,
  useRoomContext,
} from '@livekit/components-react';
import '@livekit/components-styles';
import { ConnectionState, RoomEvent, Track, type LocalTrackPublication } from 'livekit-client';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Badge, Button, Icon } from '../../components/ui/index.ts';
import { isFlagOn } from '../../shared/flags/index.ts';
import {
  canShareScreen,
  findSpeakerRoutes,
  PHONE_MEDIA_QUERY,
  type SpeakerRoutes,
  resolveLiveKitUrl,
  useMediaQuery,
  useScreenWakeLock,
} from './callEnvironment.ts';
import { DeviceNotices, GridToggle, SwitchCameraButton } from './CallControls.tsx';
import { classifyDeviceError, type DeviceKind, type DeviceProblem, type DeviceProblems } from './callDevices.ts';
import { AloneNotice, CallPeoplePanel } from './CallPeople.tsx';
import type { CallsClient } from './callsClient.ts';
import { CallStage } from './CallStage.tsx';
import { classifyDisconnect, diffMediaState, isReconnecting, type CallRoomDisconnect } from './callRoomLogic.ts';
import { formatCallDuration } from './callSignals.ts';
import { useCallPeople } from './useCallPeople.ts';
import type { CallType, JoinCallResponse, UpdateMediaRequest } from './types.ts';
import './calls.css';

export interface CallRoomProps {
  join: JoinCallResponse;
  callType: CallType;
  groupName: string;
  selfId: string;
  names: ReadonlyMap<string, string>;
  canEnd: boolean;
  busy: boolean;
  onLeave: () => void;
  onEnd: () => void;
  onDisconnected: (why: CallRoomDisconnect) => void;
  /** Called with the new microphone / camera state so Call Service can show it to others (FR-CALL-07). */
  onMediaChange: (request: UpdateMediaRequest) => void;
  onDeviceError: (message: string) => void;
  /** What the browser refused before joining. */
  deviceProblems?: DeviceProblems;
  client: CallsClient;
  /** Everyone who may be in the call, with the user. */
  memberIds: readonly string[];
  onRingError: (error: unknown) => void;
}

/**
 * The call screen once joined: the people, microphone / camera / screen-share
 * controls, Leave, and End for everyone for the caller and group admins.
 */
export default function CallRoom({
  join,
  callType,
  groupName,
  selfId,
  names,
  canEnd,
  busy,
  onLeave,
  onEnd,
  onDisconnected,
  onMediaChange,
  onDeviceError,
  deviceProblems,
  client,
  memberIds,
  onRingError,
}: CallRoomProps) {
  const isVideo = callType === 'VIDEO';
  // Initial devices follow what Call Service recorded for this join; changes are synced back.
  const [initialMedia] = useState(() => ({
    audio: !join.participant.muted,
    video: isVideo && join.participant.videoOn,
  }));
  const [serverUrl] = useState(() => resolveLiveKitUrl(join.url));
  const [screenShare] = useState(() => isVideo && canShareScreen());
  const phone = useMediaQuery(PHONE_MEDIA_QUERY);
  useScreenWakeLock(true);
  const [gridOnly, setGridOnly] = useState(false);
  const [backCamera, setBackCamera] = useState(false);
  const [problems, setProblems] = useState<DeviceProblems>(deviceProblems ?? {});
  const setProblem = useCallback(
    (kind: DeviceKind, problem?: DeviceProblem) => setProblems((before) => ({ ...before, [kind]: problem })),
    [],
  );

  return (
    <LiveKitRoom
      serverUrl={serverUrl}
      token={join.token}
      connect
      audio={initialMedia.audio}
      video={initialMedia.video}
      data-lk-theme="default"
      className={`cu-call-room${isVideo ? ' cu-call-room-video' : ' cu-call-room-audio'}`}
      onDisconnected={(reason) => onDisconnected(classifyDisconnect(reason))}
    >
      <LayoutContextProvider>
        {isFlagOn('FEATURE_CALL_MEMBERS') ? (
          <HeaderWithPeople
            groupName={groupName}
            callType={callType}
            startedAt={join.call.startedAt}
            ringing={join.call.status === 'RINGING'}
            client={client}
            callId={join.call.callId}
            memberIds={memberIds}
            names={names}
            selfId={selfId}
            onRingError={onRingError}
          />
        ) : (
          <CallHeader
            groupName={groupName}
            callType={callType}
            startedAt={join.call.startedAt}
            ringing={join.call.status === 'RINGING'}
          />
        )}
        <DeviceProblemNotices problems={problems} onProblem={setProblem} />
        <CallStage selfId={selfId} names={names} isVideo={isVideo} gridOnly={gridOnly} backCamera={backCamera} />
        <div className="cu-call-controls">
          <div className="cu-call-media-row">
            <ControlBar
              variation={phone ? 'minimal' : 'verbose'}
              saveUserChoices={false}
              controls={{
                microphone: true,
                camera: isVideo,
                screenShare,
                chat: false,
                settings: false,
                leave: false,
              }}
              onDeviceError={({ source, error }) => {
                const problem = classifyDeviceError(error);
                if (problem && source === Track.Source.Camera) setProblem('camera', problem);
                else if (problem && source === Track.Source.Microphone) setProblem('microphone', problem);
                // Closing the browser's screen picker is not a problem.
                else if (source !== Track.Source.ScreenShare || problem !== 'blocked') {
                  onDeviceError(
                    source === Track.Source.Camera
                      ? 'Could not turn the camera on. Video may not be allowed in this call.'
                      : source === Track.Source.ScreenShare
                        ? 'Could not share your screen.'
                        : 'Could not change the microphone.',
                  );
                }
              }}
            />
            {isVideo && (
              <SwitchCameraButton backCamera={backCamera} onSwitched={setBackCamera} onDeviceError={onDeviceError} />
            )}
            {isVideo && <GridToggle gridOnly={gridOnly} onToggle={() => setGridOnly((v) => !v)} />}
            <SpeakerToggle isVideo={isVideo} micStartsOn={initialMedia.audio} onDeviceError={onDeviceError} />
          </div>
          <div className="cu-call-end-actions">
            <Button variant="secondary" onClick={onLeave} loading={busy}>
              Leave
            </Button>
            {canEnd && (
              <Button variant="danger" onClick={onEnd} disabled={busy}>
                End for everyone
              </Button>
            )}
          </div>
        </div>
        <MediaStateSync
          initial={{ muted: join.participant.muted, videoOn: join.participant.videoOn }}
          onChange={onMediaChange}
        />
        <RoomAudioRenderer />
        <StartAudio label="Click to allow call audio" className="cu-call-start-audio" />
        <ConnectionStateToast />
      </LayoutContextProvider>
    </LiveKitRoom>
  );
}

/** The device notices; each goes away by itself once its device works. */
export function DeviceProblemNotices({
  problems,
  onProblem,
}: {
  problems: DeviceProblems;
  onProblem: (kind: DeviceKind, problem?: DeviceProblem) => void;
}) {
  const { localParticipant, isCameraEnabled, isMicrophoneEnabled } = useLocalParticipant();
  const current: DeviceProblems = {
    camera: isCameraEnabled ? undefined : problems.camera,
    microphone: isMicrophoneEnabled ? undefined : problems.microphone,
  };
  const retry = async (kinds: readonly DeviceKind[]) => {
    for (const kind of kinds) {
      try {
        if (kind === 'camera') await localParticipant.setCameraEnabled(true);
        else await localParticipant.setMicrophoneEnabled(true);
        onProblem(kind);
      } catch (error) {
        onProblem(kind, classifyDeviceError(error) ?? 'busy');
      }
    }
  };
  return (
    <DeviceNotices problems={current} onDismiss={(kinds) => kinds.forEach((kind) => onProblem(kind))} onRetry={retry} />
  );
}

export interface CallHeaderProps {
  groupName: string;
  callType: CallType;
  startedAt: string;
  ringing: boolean;
  leading?: ReactNode;
  children?: ReactNode;
}

/** The header with the People button, its panel, and the way to ring the others again. */
export function HeaderWithPeople({
  client,
  callId,
  memberIds,
  names,
  selfId,
  onRingError,
  ringing,
  visible = true,
  ...header
}: Omit<CallHeaderProps, 'children'> & {
  client: CallsClient;
  callId: string;
  memberIds: readonly string[];
  names: ReadonlyMap<string, string>;
  selfId: string;
  onRingError: (error: unknown) => void;
  /** False while the call is minimised. */
  visible?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const { people, known, alone, ringingIds, ring } = useCallPeople({
    client,
    callId,
    memberIds,
    visible,
    watching: open,
    onError: onRingError,
  });
  const connected = useConnectionState() === ConnectionState.Connected;
  return (
    <>
      <CallHeader {...header} ringing={known ? people.some(({ state }) => state === 'ringing') : ringing}>
        <button
          type="button"
          className="cu-call-people-button"
          aria-label="People"
          title="People"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          <Icon name="users" size={20} />
        </button>
      </CallHeader>
      {alone && known && connected && !open && (
        <AloneNotice
          people={people}
          names={names}
          busy={ringingIds.size > 0}
          onRing={(ids) => void ring(ids)}
          onChoose={() => setOpen(true)}
        />
      )}
      {open && (
        <CallPeoplePanel
          people={people}
          names={names}
          selfId={selfId}
          busyIds={ringingIds}
          onRing={(ids) => void ring(ids)}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}

export function CallHeader({ groupName, callType, startedAt, ringing, leading, children }: CallHeaderProps) {
  const participants = useParticipants();
  const connectionState = useConnectionState();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const startedMs = Date.parse(startedAt);
  const reconnecting = isReconnecting(connectionState);
  const connecting = reconnecting || connectionState === ConnectionState.Connecting;
  const waiting = ringing && participants.length <= 1;

  return (
    <div className="cu-call-header">
      <div className="cu-call-header-leading">
        {leading}
        <div className="cu-call-header-meta">
          <h2 className="cu-call-header-title">{groupName}</h2>
          <p className="cu-call-header-sub">
            {callType === 'VIDEO' ? 'Video call' : 'Audio call'} · {participants.length}{' '}
            {participants.length === 1 ? 'person' : 'people'}
          </p>
        </div>
      </div>
      <div className="cu-call-header-status">
        {connecting ? (
          <span className="cu-call-status-pill cu-call-status-connecting" role="status">
            <span className="cu-call-status-dot" aria-hidden="true" />
            {reconnecting ? 'Reconnecting…' : 'Connecting…'}
          </span>
        ) : waiting ? (
          <Badge tone="accent">Ringing…</Badge>
        ) : (
          <Badge tone="success">{Number.isFinite(startedMs) ? formatCallDuration(now - startedMs) : 'Live'}</Badge>
        )}
        {children}
      </div>
    </div>
  );
}

/**
 * Loudspeaker / earpiece switch for phones. Shown only where the browser offers both routes (Chrome
 * on Android); video calls start on the loudspeaker unless a headset is connected.
 */
export function SpeakerToggle({
  isVideo,
  micStartsOn,
  onDeviceError,
}: {
  isVideo: boolean;
  micStartsOn: boolean;
  onDeviceError: (message: string) => void;
}) {
  const room = useRoomContext();
  const connectionState = useConnectionState();
  const [routes, setRoutes] = useState<SpeakerRoutes | null>(null);
  const [speakerOn, setSpeakerOn] = useState(false);
  const [switching, setSwitching] = useState(false);
  const defaultApplied = useRef(false);
  const connected = connectionState === ConnectionState.Connected;

  const select = useCallback(
    async (on: boolean, found: SpeakerRoutes) => {
      setSwitching(true);
      try {
        // Resolves false when the browser reports a different device id than the one asked for,
        // which Android can do for route devices even though the route changed; errors throw.
        await room.switchActiveDevice(found.kind, on ? found.speakerId : found.earpieceId);
        setSpeakerOn(on);
      } catch {
        onDeviceError('Could not switch between the speaker and the earpiece.');
      } finally {
        setSwitching(false);
      }
    },
    [room, onDeviceError],
  );
  // The device-list effect runs once per connection; it reads the latest select through this ref.
  const selectRef = useRef(select);
  useEffect(() => {
    selectRef.current = select;
  }, [select]);

  useEffect(() => {
    const mediaDevices = typeof navigator !== 'undefined' ? navigator.mediaDevices : undefined;
    if (!connected || !mediaDevices?.enumerateDevices) return undefined;
    let cancelled = false;
    let stopWaiting = () => {};
    // Switching while the joining microphone is still being published loses the switch (the publish
    // reopens the default mic), so wait for it. A muted join publishes nothing: the switch then just
    // sets the device the microphone will use once turned on.
    const applyOnceMicIsUp = (apply: () => void) => {
      const micUp = () => Boolean(room.localParticipant.getTrackPublication(Track.Source.Microphone)?.track);
      if (!micStartsOn || micUp()) {
        apply();
        return;
      }
      const onPublished = (publication: LocalTrackPublication) => {
        if (publication.source !== Track.Source.Microphone) return;
        stopWaiting();
        if (!cancelled) apply();
      };
      room.on(RoomEvent.LocalTrackPublished, onPublished);
      stopWaiting = () => room.off(RoomEvent.LocalTrackPublished, onPublished);
    };
    const refresh = () => {
      mediaDevices
        .enumerateDevices()
        .then((devices) => {
          if (cancelled) return;
          const found = findSpeakerRoutes(devices);
          setRoutes(found);
          // Video calls start on the loudspeaker, like phone apps do, unless a headset is in use.
          if (found && !defaultApplied.current) {
            defaultApplied.current = true;
            if (isVideo && !found.headset) applyOnceMicIsUp(() => void selectRef.current(true, found));
          }
        })
        .catch(() => undefined);
    };
    refresh();
    mediaDevices.addEventListener?.('devicechange', refresh);
    return () => {
      cancelled = true;
      stopWaiting();
      mediaDevices.removeEventListener?.('devicechange', refresh);
    };
  }, [connected, isVideo, micStartsOn, room]);

  if (!routes) return null;
  return (
    <button
      type="button"
      className="lk-button cu-call-speaker"
      aria-label="Speaker"
      aria-pressed={speakerOn}
      disabled={switching}
      onClick={() => void select(!speakerOn, routes)}
      title={speakerOn ? 'Using the loudspeaker: tap for the earpiece' : 'Using the earpiece: tap for the loudspeaker'}
    >
      <SpeakerIcon on={speakerOn} />
    </button>
  );
}

function SpeakerIcon({ on }: { on: boolean }) {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M11 5 6 9H3v6h3l5 4V5z" fill="currentColor" />
      {on ? (
        <>
          <path d="M15.5 8.5a5 5 0 0 1 0 7" />
          <path d="M18.5 5.5a9 9 0 0 1 0 13" />
        </>
      ) : (
        <path d="M15.5 10.5a2 2 0 0 1 0 3" />
      )}
    </svg>
  );
}

/** How long the mic / camera state must hold before it is sent, so publish start-up does not flap. */
const MEDIA_SYNC_DEBOUNCE_MS = 600;

/** Tells Call Service when the local microphone or camera changes (FR-CALL-07). */
export function MediaStateSync({
  initial,
  onChange,
}: {
  initial: { muted: boolean; videoOn: boolean };
  onChange: (request: UpdateMediaRequest) => void;
}) {
  const { isMicrophoneEnabled, isCameraEnabled } = useLocalParticipant();
  const connectionState = useConnectionState();
  // Seeded with what the join recorded.
  const lastSent = useRef(initial);

  useEffect(() => {
    if (connectionState !== ConnectionState.Connected) {
      return;
    }
    const next = { muted: !isMicrophoneEnabled, videoOn: isCameraEnabled };
    const timer = setTimeout(() => {
      const request = diffMediaState(lastSent.current, next);
      if (request) {
        lastSent.current = next;
        onChange(request);
      }
    }, MEDIA_SYNC_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [connectionState, isMicrophoneEnabled, isCameraEnabled, onChange]);

  return null;
}
