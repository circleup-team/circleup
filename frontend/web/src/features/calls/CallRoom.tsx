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
  useTracks,
  VideoTrack,
  isTrackReference,
} from '@livekit/components-react';
import '@livekit/components-styles';
import { ConnectionState, Track } from 'livekit-client';
import { useEffect, useRef, useState } from 'react';
import { Badge, Button } from '../../components/ui/index.ts';
import {
  canShareScreen,
  PHONE_MEDIA_QUERY,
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
      className="cu-call-room"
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
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const startedMs = Date.parse(startedAt);
  const waiting = ringing && participants.length <= 1;

  return (
    <div className="cu-call-header">
      <div>
        <h2 className="cu-call-header-title">{groupName}</h2>
        <p className="cu-call-header-sub">
          {callType === 'VIDEO' ? 'Video call' : 'Audio call'} · {participants.length}{' '}
          {participants.length === 1 ? 'person' : 'people'}
        </p>
      </div>
      {waiting ? (
        <Badge tone="accent">Ringing members…</Badge>
      ) : (
        <Badge tone="success">{Number.isFinite(startedMs) ? formatCallDuration(now - startedMs) : 'Live'}</Badge>
      )}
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
  const micMuted = useIsMuted({ participant, source: Track.Source.Microphone });
  const speaking = useIsSpeaking(participant);
  const name = displayNameFor(participant.identity, names, selfId);
  const isScreen = trackRef.source === Track.Source.ScreenShare;
  const showVideo =
    isVideo && isTrackReference(trackRef) && trackRef.publication !== undefined && !trackRef.publication.isMuted;

  return (
    <div className={`cu-call-tile-inner${speaking ? ' cu-call-tile-speaking' : ''}`}>
      {showVideo && isTrackReference(trackRef) ? (
        <VideoTrack trackRef={trackRef} className="cu-call-video" />
      ) : (
        <div className="cu-call-tile-avatar" aria-hidden="true">
          {initialsFor(name)}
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
