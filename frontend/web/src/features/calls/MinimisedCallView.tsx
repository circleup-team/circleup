import {
  isTrackReference,
  useConnectionState,
  useLocalParticipant,
  useSpeakingParticipants,
  useTracks,
  VideoTrack,
  type TrackReferenceOrPlaceholder,
} from '@livekit/components-react';
import { ConnectionState, Track } from 'livekit-client';
import { useEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from '../../components/ui/index.ts';
import { displayNameFor, initialsFor } from './callNames.ts';
import { formatCallDuration } from './callSignals.ts';
import {
  AUDIO_BAR_HEIGHT_PX,
  clampPipPosition,
  cornerPosition,
  nearestPipCorner,
  pipInsetsForViewport,
  pipSizeForViewport,
  type ActiveCallSession,
  type PipCorner,
  type PipPosition,
  type PipSize,
  type ViewportSize,
} from './callSessionLogic.ts';

function readViewport(): ViewportSize {
  if (typeof window === 'undefined') return { width: 1280, height: 800 };
  return { width: window.innerWidth, height: window.innerHeight };
}

/* ---------- Pure presentational views (testable without LiveKit room) ---------- */

export interface MinimisedAudioBarViewProps {
  callId: string;
  groupName: string;
  elapsedMs: number;
  micOn: boolean;
  reconnecting?: boolean;
  connecting?: boolean;
  busy?: boolean;
  isDirect?: boolean;
  onMaximise: () => void;
  onToggleMic: () => void;
  onEnd: () => void;
}

/** Slim top bar shown while an audio call is minimised. */
export function MinimisedAudioBarView({
  callId,
  groupName,
  elapsedMs,
  micOn,
  reconnecting = false,
  connecting = false,
  busy = false,
  isDirect = false,
  onMaximise,
  onToggleMic,
  onEnd,
}: MinimisedAudioBarViewProps) {
  const statusText = reconnecting
    ? 'Reconnecting…'
    : connecting
      ? 'Connecting…'
      : `In call · ${formatCallDuration(elapsedMs)}`;
  const endLabel = isDirect ? 'End call' : 'Leave call';

  return (
    <div
      className={`cu-call-bar${reconnecting ? ' is-reconnecting' : ''}`}
      role="region"
      aria-label={`Active audio call with ${groupName}`}
      data-call-id={callId}
    >
      <button
        type="button"
        className="cu-call-bar-main"
        onClick={onMaximise}
        aria-label={`Return to audio call with ${groupName}`}
      >
        <span className={`cu-call-bar-dot${reconnecting || connecting ? ' is-warn' : ''}`} aria-hidden="true" />
        <span className="cu-call-bar-text">
          {reconnecting ? (
            <>Reconnecting… · {groupName}</>
          ) : (
            <>
              In call - {groupName} - <span className="cu-call-bar-time">{formatCallDuration(elapsedMs)}</span>
            </>
          )}
        </span>
        <span className="cu-call-bar-status-sr" aria-live="polite">
          {statusText}
        </span>
      </button>
      <div className="cu-call-bar-actions">
        <button
          type="button"
          className={`cu-call-mini-btn${!micOn ? ' is-muted' : ''}`}
          aria-label={micOn ? 'Mute microphone' : 'Unmute microphone'}
          aria-pressed={!micOn}
          title={micOn ? 'Mute' : 'Unmute'}
          onClick={onToggleMic}
        >
          <Icon name={micOn ? 'mic' : 'micOff'} size={16} />
        </button>
        <button
          type="button"
          className="cu-call-mini-btn is-danger"
          aria-label={endLabel}
          title={endLabel}
          disabled={busy}
          onClick={onEnd}
        >
          <span className="cu-call-mini-hangup" aria-hidden="true">
            <Icon name="phone" size={16} />
          </span>
        </button>
      </div>
    </div>
  );
}

export interface MinimisedVideoWindowViewProps {
  callId: string;
  groupName: string;
  speakerName: string;
  micOn: boolean;
  reconnecting?: boolean;
  connecting?: boolean;
  busy?: boolean;
  isDirect?: boolean;
  dragging?: boolean;
  backCamera?: boolean;
  style?: CSSProperties;
  media?: ReactNode;
  onMaximise: () => void;
  onToggleMic: () => void;
  onEnd: () => void;
  onPointerDown?: (event: ReactPointerEvent<HTMLDivElement>) => void;
  onPointerMove?: (event: ReactPointerEvent<HTMLDivElement>) => void;
  onPointerUp?: (event: ReactPointerEvent<HTMLDivElement>) => void;
  onPointerCancel?: (event: ReactPointerEvent<HTMLDivElement>) => void;
}

/** Floating draggable corner window shown while a video call is minimised. */
export function MinimisedVideoWindowView({
  callId,
  groupName,
  speakerName,
  micOn,
  reconnecting = false,
  connecting = false,
  busy = false,
  isDirect = false,
  dragging = false,
  backCamera = false,
  style,
  media,
  onMaximise,
  onToggleMic,
  onEnd,
  onPointerDown,
  onPointerMove,
  onPointerUp,
  onPointerCancel,
}: MinimisedVideoWindowViewProps) {
  const endLabel = isDirect ? 'End call' : 'Leave call';

  return (
    <div
      className={`cu-call-pip${dragging ? ' is-dragging' : ''}`}
      role="region"
      aria-label={`Minimised video call with ${groupName}`}
      data-call-id={callId}
      data-back-camera={backCamera || undefined}
      style={style}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
    >
      <button
        type="button"
        className="cu-call-pip-tap"
        aria-label={`Return to video call with ${groupName}`}
        onClick={onMaximise}
      >
        {media ?? (
          <span className="cu-call-pip-avatar" aria-hidden="true">
            {initialsFor(speakerName || groupName)}
          </span>
        )}
        <span className="cu-call-pip-label">{speakerName || groupName}</span>
        {(reconnecting || connecting) && (
          <span className="cu-call-pip-status" role="status">
            {reconnecting ? 'Reconnecting…' : 'Connecting…'}
          </span>
        )}
      </button>
      <button
        type="button"
        className="cu-call-pip-expand"
        aria-label="Full screen"
        title="Full screen"
        onClick={onMaximise}
      >
        <span className="cu-call-mini-btn">
          <Icon name="expand" size={15} />
        </span>
      </button>
      <div className="cu-call-pip-actions">
        <button
          type="button"
          className={`cu-call-mini-btn${!micOn ? ' is-muted' : ''}`}
          aria-label={micOn ? 'Mute microphone' : 'Unmute microphone'}
          aria-pressed={!micOn}
          title={micOn ? 'Mute' : 'Unmute'}
          onClick={onToggleMic}
        >
          <Icon name={micOn ? 'mic' : 'micOff'} size={15} />
        </button>
        <button
          type="button"
          className="cu-call-mini-btn is-danger"
          aria-label={endLabel}
          title={endLabel}
          disabled={busy}
          onClick={onEnd}
        >
          <span className="cu-call-mini-hangup" aria-hidden="true">
            <Icon name="phone" size={15} />
          </span>
        </button>
      </div>
    </div>
  );
}

/* ---------- LiveKit-connected portals ---------- */

export interface MinimisedAudioBarProps {
  session: ActiveCallSession;
  elapsedMs: number;
  busy: boolean;
  onMaximise: () => void;
  onToggleMic: () => void;
  onEnd: () => void;
}

export function MinimisedAudioBar({
  session,
  elapsedMs,
  busy,
  onMaximise,
  onToggleMic,
  onEnd,
}: MinimisedAudioBarProps) {
  const { isMicrophoneEnabled } = useLocalParticipant();
  const connectionState = useConnectionState();

  useEffect(() => {
    if (typeof document === 'undefined') return undefined;
    document.documentElement.style.setProperty(
      '--call-bar-height',
      `calc(${AUDIO_BAR_HEIGHT_PX}px + env(safe-area-inset-top, 0px))`,
    );
    return () => {
      document.documentElement.style.removeProperty('--call-bar-height');
    };
  }, []);

  const node = (
    <MinimisedAudioBarView
      callId={session.callId}
      groupName={session.groupName}
      elapsedMs={elapsedMs}
      micOn={isMicrophoneEnabled}
      reconnecting={connectionState === ConnectionState.Reconnecting}
      connecting={connectionState === ConnectionState.Connecting}
      busy={busy}
      isDirect={session.callScope === 'DIRECT'}
      onMaximise={onMaximise}
      onToggleMic={onToggleMic}
      onEnd={onEnd}
    />
  );

  return typeof document === 'undefined' ? node : createPortal(node, document.body);
}

export interface MinimisedVideoWindowProps {
  session: ActiveCallSession;
  selfId: string;
  backCamera: boolean;
  busy: boolean;
  onMaximise: () => void;
  onToggleMic: () => void;
  onEnd: () => void;
}

const DRAG_THRESHOLD_PX = 6;

function pickActiveTrack(
  tracks: readonly TrackReferenceOrPlaceholder[],
  speakingIds: readonly string[],
): TrackReferenceOrPlaceholder | null {
  const remotes = tracks.filter((t) => !t.participant.isLocal);
  const remoteScreen = remotes.find((t) => t.source === Track.Source.ScreenShare && isTrackReference(t));
  if (remoteScreen) return remoteScreen;
  const speakingRemote = remotes.find(
    (t) => t.source === Track.Source.Camera && speakingIds.includes(t.participant.identity),
  );
  if (speakingRemote) return speakingRemote;
  const remoteWithVideo = remotes.find(
    (t) => t.source === Track.Source.Camera && isTrackReference(t) && Boolean(t.publication.track) && !t.publication.isMuted,
  );
  if (remoteWithVideo) return remoteWithVideo;
  if (remotes.length > 0) return remotes[0]!;
  return tracks.find((t) => t.participant.isLocal && t.source === Track.Source.Camera) ?? null;
}

export function MinimisedVideoWindow({
  session,
  selfId,
  backCamera,
  busy,
  onMaximise,
  onToggleMic,
  onEnd,
}: MinimisedVideoWindowProps) {
  const { isMicrophoneEnabled } = useLocalParticipant();
  const connectionState = useConnectionState();
  const speaking = useSpeakingParticipants().map((p) => p.identity);
  const tracks = useTracks(
    [
      { source: Track.Source.Camera, withPlaceholder: true },
      { source: Track.Source.ScreenShare, withPlaceholder: false },
    ],
    { onlySubscribed: false },
  );

  const [viewport, setViewport] = useState<ViewportSize>(readViewport);
  const [corner, setCorner] = useState<PipCorner>('bottom-right');
  const [dragPos, setDragPos] = useState<PipPosition | null>(null);
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
    moved: boolean;
  } | null>(null);
  const suppressClickRef = useRef(false);

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const onResize = () => setViewport(readViewport());
    window.addEventListener('resize', onResize);
    window.addEventListener('orientationchange', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
      window.removeEventListener('orientationchange', onResize);
    };
  }, []);

  const size: PipSize = pipSizeForViewport(viewport.width);
  const insets = pipInsetsForViewport(viewport.width);
  const snappedPos = cornerPosition(corner, size, viewport, insets);
  const activePos = dragPos ? clampPipPosition(dragPos, size, viewport, insets) : snappedPos;

  const shown = pickActiveTrack(tracks, speaking);
  const showVideo = Boolean(
    shown && isTrackReference(shown) && shown.publication.track && !shown.publication.isMuted,
  );
  const speakerName = shown
    ? displayNameFor(shown.participant.identity, session.names, selfId)
    : session.groupName;
  const isSelfBack = Boolean(shown?.participant.isLocal && backCamera);

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 && event.pointerType === 'mouse') return;
    if ((event.target as Element | null)?.closest('.cu-call-pip-actions, .cu-call-pip-expand')) return;
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      originX: activePos.x,
      originY: activePos.y,
      moved: false,
    };
    suppressClickRef.current = false;
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const state = dragRef.current;
    if (!state || state.pointerId !== event.pointerId) return;
    const dx = event.clientX - state.startX;
    const dy = event.clientY - state.startY;
    if (!state.moved && Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) return;
    if (!state.moved) {
      state.moved = true;
      suppressClickRef.current = true;
      // Only once it is a drag: a captured pointer sends its click here, not to the button that opens the call.
      try {
        event.currentTarget.setPointerCapture(event.pointerId);
      } catch {
        // Synthetic pointer events in some browsers may not have an active pointerId.
      }
    }
    setDragPos(clampPipPosition({ x: state.originX + dx, y: state.originY + dy }, size, viewport, insets));
  };

  const finishDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    const state = dragRef.current;
    if (!state || state.pointerId !== event.pointerId) return;
    dragRef.current = null;
    try {
      event.currentTarget.releasePointerCapture(event.pointerId);
    } catch {
      // Ignore release errors.
    }
    if (state.moved) {
      const next = clampPipPosition(
        {
          x: state.originX + (event.clientX - state.startX),
          y: state.originY + (event.clientY - state.startY),
        },
        size,
        viewport,
        insets,
      );
      setCorner(nearestPipCorner(next, size, viewport, insets));
      // The click of this drag, if there is one, comes before this runs.
      window.setTimeout(() => {
        suppressClickRef.current = false;
      }, 0);
    }
    setDragPos(null);
  };

  const handleMaximise = () => {
    if (suppressClickRef.current) {
      suppressClickRef.current = false;
      return;
    }
    onMaximise();
  };

  const style: CSSProperties = {
    width: `${size.width}px`,
    height: `${size.height}px`,
    left: `${activePos.x}px`,
    top: `${activePos.y}px`,
  };

  const node = (
    <MinimisedVideoWindowView
      callId={session.callId}
      groupName={session.groupName}
      speakerName={speakerName}
      micOn={isMicrophoneEnabled}
      reconnecting={connectionState === ConnectionState.Reconnecting}
      connecting={connectionState === ConnectionState.Connecting}
      busy={busy}
      isDirect={session.callScope === 'DIRECT'}
      dragging={dragPos !== null}
      backCamera={isSelfBack}
      style={style}
      media={
        showVideo && shown && isTrackReference(shown) ? (
          <VideoTrack trackRef={shown} className="cu-call-pip-video" />
        ) : undefined
      }
      onMaximise={handleMaximise}
      onToggleMic={onToggleMic}
      onEnd={onEnd}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={finishDrag}
      onPointerCancel={finishDrag}
    />
  );

  return typeof document === 'undefined' ? node : createPortal(node, document.body);
}
