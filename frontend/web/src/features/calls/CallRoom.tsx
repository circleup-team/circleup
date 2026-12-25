import {
  ConnectionStateToast,
  ControlBar,
  GridLayout,
  LayoutContextProvider,
  LiveKitRoom,
  ParticipantTile,
  RoomAudioRenderer,
  StartAudio,
  useEnsureTrackRef,
  useIsMuted,
  useIsSpeaking,
  useLocalParticipant,
  useParticipants,
  useConnectionState,
  useRoomContext,
  useTracks,
  VideoTrack,
  isTrackReference,
} from '@livekit/components-react';
import '@livekit/components-styles';
import { ConnectionState, RoomEvent, Track, type LocalTrackPublication } from 'livekit-client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Badge, Button } from '../../components/ui/index.ts';
import {
  canShareScreen,
  findSpeakerRoutes,
  PHONE_MEDIA_QUERY,
  type SpeakerRoutes,
  resolveLiveKitUrl,
  useMediaQuery,
  useScreenWakeLock,
} from './callEnvironment.ts';
import { displayNameFor, initialsFor } from './callNames.ts';
import { classifyDisconnect, diffMediaState, type CallRoomDisconnect } from './callRoomLogic.ts';
import { formatCallDuration } from './callSignals.ts';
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
}

/**
 * The call screen once joined: LiveKit room with a participant grid, mic / camera / screen-share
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
      onMediaDeviceFailure={(_failure, kind) =>
        onDeviceError(
          kind === 'videoinput'
            ? 'Camera unavailable. Check browser permissions.'
            : 'Microphone unavailable. Check browser permissions.',
        )
      }
    >
      <LayoutContextProvider>
        <CallHeader
          groupName={groupName}
          callType={callType}
          startedAt={join.call.startedAt}
          ringing={join.call.status === 'RINGING'}
        />
        <div className="cu-call-stage">
          <CallGrid selfId={selfId} names={names} isVideo={isVideo} />
        </div>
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
              onDeviceError={({ source }) =>
                onDeviceError(
                  source === Track.Source.Camera
                    ? 'Could not turn the camera on. Video may not be allowed in this call.'
                    : 'Could not change the microphone or screen share.',
                )
              }
            />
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

function CallHeader({
  groupName,
  callType,
  startedAt,
  ringing,
}: {
  groupName: string;
  callType: CallType;
  startedAt: string;
  ringing: boolean;
}) {
  const participants = useParticipants();
  const connectionState = useConnectionState();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const startedMs = Date.parse(startedAt);
  const connecting =
    connectionState === ConnectionState.Connecting ||
    connectionState === ConnectionState.Reconnecting;
  const waiting = ringing && participants.length <= 1;

  return (
    <div className="cu-call-header">
      <div className="cu-call-header-meta">
        <h2 className="cu-call-header-title">{groupName}</h2>
        <p className="cu-call-header-sub">
          {callType === 'VIDEO' ? 'Video call' : 'Audio call'} · {participants.length}{' '}
          {participants.length === 1 ? 'person' : 'people'}
        </p>
      </div>
      <div className="cu-call-header-status">
        {connecting ? (
          <span className="cu-call-status-pill cu-call-status-connecting" role="status">
            <span className="cu-call-status-dot" aria-hidden="true" />
            {connectionState === ConnectionState.Reconnecting ? 'Reconnecting…' : 'Connecting…'}
          </span>
        ) : waiting ? (
          <Badge tone="accent">Ringing members…</Badge>
        ) : (
          <Badge tone="success">{Number.isFinite(startedMs) ? formatCallDuration(now - startedMs) : 'Live'}</Badge>
        )}
      </div>
    </div>
  );
}

function CallGrid({ selfId, names, isVideo }: { selfId: string; names: ReadonlyMap<string, string>; isVideo: boolean }) {
  const tracks = useTracks(
    [
      { source: Track.Source.Camera, withPlaceholder: true },
      { source: Track.Source.ScreenShare, withPlaceholder: false },
    ],
    { onlySubscribed: false },
  );
  return (
    <GridLayout tracks={tracks} className="cu-call-grid">
      <ParticipantTile className="cu-call-tile">
        <CallTileContent selfId={selfId} names={names} isVideo={isVideo} />
      </ParticipantTile>
    </GridLayout>
  );
}

function CallTileContent({ selfId, names, isVideo }: { selfId: string; names: ReadonlyMap<string, string>; isVideo: boolean }) {
  const trackRef = useEnsureTrackRef();
  const participant = trackRef.participant;
  const connectionState = useConnectionState();
  const participants = useParticipants();
  const micMuted = useIsMuted({ participant, source: Track.Source.Microphone });
  const speaking = useIsSpeaking(participant);
  const name = displayNameFor(participant.identity, names, selfId);
  const isScreen = trackRef.source === Track.Source.ScreenShare;
  const showVideo =
    isVideo && isTrackReference(trackRef) && trackRef.publication !== undefined && !trackRef.publication.isMuted;
  const pulsingAvatar =
    !showVideo &&
    (connectionState === ConnectionState.Connecting ||
      connectionState === ConnectionState.Reconnecting ||
      participants.length <= 1);

  return (
    <div className={`cu-call-tile-inner${speaking ? ' cu-call-tile-speaking' : ''}`}>
      {showVideo && isTrackReference(trackRef) ? (
        <VideoTrack trackRef={trackRef} className="cu-call-video" />
      ) : (
        <div className={`cu-call-tile-avatar-wrap${pulsingAvatar ? ' cu-call-avatar-pulsing' : ''}`}>
          {pulsingAvatar && <span className="cu-call-tile-pulse" aria-hidden="true" />}
          <div className="cu-call-tile-avatar" aria-hidden="true">
            {initialsFor(name)}
          </div>
        </div>
      )}
      <div className="cu-call-tile-label">
        <span className="cu-call-tile-name">{isScreen ? `${name} · screen` : name}</span>
        {!isScreen && micMuted && (
          <span className="cu-call-tile-muted" aria-label="Microphone off" title="Microphone off">
            muted
          </span>
        )}
      </div>
    </div>
  );
}

/**
 * Loudspeaker / earpiece switch for phones. Shown only where the browser offers both routes (Chrome
 * on Android); video calls start on the loudspeaker unless a headset is connected.
 */
function SpeakerToggle({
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
function MediaStateSync({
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
