import {
  isTrackReference,
  ParticipantTile,
  useConnectionState,
  useEnsureTrackRef,
  useIsMuted,
  useIsSpeaking,
  useSpeakingParticipants,
  useTracks,
  VideoTrack,
  type TrackReferenceOrPlaceholder,
} from '@livekit/components-react';
import { ConnectionState, Track } from 'livekit-client';
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { displayNameFor, initialsFor } from './callNames.ts';
import { gridLayout, nextSpeaker, selfTile, speakerLayout, type TileRect } from './callLayout.ts';

export interface CallStageProps {
  selfId: string;
  names: ReadonlyMap<string, string>;
  isVideo: boolean;
  /** Keeps everyone the same size, whoever talks. */
  gridOnly: boolean;
  /** The camera shown to others faces away from you: do not mirror your preview. */
  backCamera: boolean;
}

const tileKey = ({ participant, source }: TrackReferenceOrPlaceholder) => `${participant.identity}:${source}`;

/**
 * The people in the call. Video: others in a grid, the speaker (or a shared screen) large, yourself
 * in the corner. Audio: everyone, you too, in a grid of initials.
 */
export function CallStage({ selfId, names, isVideo, gridOnly, backCamera }: CallStageProps) {
  const tracks = useTracks(
    [
      { source: Track.Source.Camera, withPlaceholder: true },
      { source: Track.Source.ScreenShare, withPlaceholder: false },
    ],
    { onlySubscribed: false },
  );
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const stage = stageRef.current;
    if (!stage) return undefined;
    const measure = () => setSize({ width: stage.clientWidth, height: stage.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(stage);
    return () => observer.disconnect();
  }, []);

  const own = tracks.find((track) => track.participant.isLocal && track.source === Track.Source.Camera);
  const sharing = tracks.some((track) => track.participant.isLocal && track.source === Track.Source.ScreenShare);
  // Your own screen inside itself would repeat endlessly.
  const shown = tracks.filter((track) => !track.participant.isLocal || (!isVideo && track === own));
  const others = shown.filter((track) => track.source === Track.Source.Camera && !track.participant.isLocal);
  const speaker = useSpeaker(others.map((track) => track.participant.identity));

  const screen = shown.findIndex((track) => track.source === Track.Source.ScreenShare);
  const talking = gridOnly || !isVideo || others.length < 2 ? -1 : shown.findIndex((t) => t.participant.identity === speaker);
  const main = screen >= 0 ? screen : talking;
  const { width, height } = size;
  const layout = main >= 0 ? speakerLayout(shown.length, main, width, height) : gridLayout(shown.length, width, height);
  const hidden = layout.tiles.filter((tile) => tile === null).length;
  const alone = shown.length === 0;

  return (
    <div className="cu-call-stage" ref={stageRef} data-view={main >= 0 ? 'speaker' : 'grid'}>
      <div className="cu-call-grid" style={{ overflowY: layout.height > height + 1 ? 'auto' : 'hidden' }}>
        <div style={{ height: layout.height }} aria-hidden="true" />
        {shown.map((track, index) => {
          const rect = layout.tiles[index];
          return (
            rect && (
              <CallTile key={tileKey(track)} track={track} rect={rect} selfId={selfId} names={names} isVideo={isVideo} />
            )
          );
        })}
      </div>
      {isVideo && own && width > 0 && (
        <CallTile
          key="self"
          className={alone ? undefined : 'cu-call-self'}
          track={own}
          rect={alone ? { left: 0, top: 0, width, height } : selfTile(width, height)}
          selfId={selfId}
          names={names}
          isVideo
          alone={alone}
          backCamera={backCamera}
        />
      )}
      {hidden > 0 && <span className="cu-call-stage-note">{hidden} more in grid view</span>}
      {sharing && <span className="cu-call-stage-note">You are sharing your screen</span>}
    </div>
  );
}

/** Who is shown large: whoever talks, for as long as they talk and a little after. */
function useSpeaker(others: readonly string[]): string | null {
  const speaking = useSpeakingParticipants().map((participant) => participant.identity);
  const [speaker, setSpeaker] = useState<string | null>(null);
  const next = nextSpeaker(speaker, speaking, others);
  const id = next?.id ?? null;
  const afterMs = next?.afterMs ?? -1;
  useEffect(() => {
    if (afterMs < 0) return undefined;
    const timer = setTimeout(() => setSpeaker(id), afterMs);
    return () => clearTimeout(timer);
  }, [id, afterMs]);
  return speaker;
}

interface CallTileProps {
  track: TrackReferenceOrPlaceholder;
  rect: TileRect;
  selfId: string;
  names: ReadonlyMap<string, string>;
  isVideo: boolean;
  className?: string;
  alone?: boolean;
  backCamera?: boolean;
}

function CallTile({ track, rect, className, ...content }: CallTileProps) {
  // Inline, so LiveKit's own `.lk-participant-tile { position: relative }` cannot win.
  const style: CSSProperties = { position: 'absolute', ...rect };
  return (
    <ParticipantTile trackRef={track} className={`cu-call-tile${className ? ` ${className}` : ''}`} style={style}>
      <CallTileContent {...content} small={rect.width < 180} />
    </ParticipantTile>
  );
}

function CallTileContent({
  selfId,
  names,
  isVideo,
  small,
  alone = false,
  backCamera = false,
}: Omit<CallTileProps, 'track' | 'rect' | 'className'> & { small: boolean }) {
  const trackRef = useEnsureTrackRef();
  const { participant } = trackRef;
  const connectionState = useConnectionState();
  const micMuted = useIsMuted({ participant, source: Track.Source.Microphone });
  const speaking = useIsSpeaking(participant);
  const name = displayNameFor(participant.identity, names, selfId);
  const isScreen = trackRef.source === Track.Source.ScreenShare;
  const showVideo =
    isVideo && isTrackReference(trackRef) && Boolean(trackRef.publication.track) && !trackRef.publication.isMuted;
  const waiting = alone || connectionState !== ConnectionState.Connected;
  const label = small ? name.split(/\s+/)[0] : name;

  return (
    <div
      className={`cu-call-tile-inner${speaking && !isScreen ? ' cu-call-tile-speaking' : ''}`}
      data-back-camera={backCamera || undefined}
    >
      {showVideo && isTrackReference(trackRef) ? (
        <VideoTrack trackRef={trackRef} className="cu-call-video" />
      ) : (
        <div className={`cu-call-tile-avatar-wrap${waiting ? ' cu-call-avatar-pulsing' : ''}`}>
          {waiting && <span className="cu-call-tile-pulse" aria-hidden="true" />}
          <div className="cu-call-tile-avatar" aria-hidden="true">
            {initialsFor(name)}
          </div>
        </div>
      )}
      <div className="cu-call-tile-label" title={name}>
        <span className="cu-call-tile-name">
          {small && participant.isLocal ? 'You' : isScreen ? `${label} · screen` : label}
        </span>
        {!isScreen && micMuted && (
          <span className="cu-call-tile-muted" role="img" aria-label="Microphone off" title="Microphone off">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
              <path d="M12 15a3 3 0 0 0 3-3V6a3 3 0 0 0-6 0v6a3 3 0 0 0 3 3ZM6 11.500a6 6 0 0 0 12 0M12 17.500V21M4 4l16 16" />
            </svg>
          </span>
        )}
      </div>
    </div>
  );
}
