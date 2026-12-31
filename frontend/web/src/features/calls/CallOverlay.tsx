import { ControlBar } from '@livekit/components-react';
import { Track } from 'livekit-client';
import { useEffect, useRef, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { Button, Icon } from '../../components/ui/index.ts';
import { isFlagOn } from '../../shared/flags/index.ts';
import { GridToggle, SwitchCameraButton } from './CallControls.tsx';
import { classifyDeviceError, type DeviceKind, type DeviceProblem, type DeviceProblems } from './callDevices.ts';
import { canShareScreen, PHONE_MEDIA_QUERY, useMediaQuery } from './callEnvironment.ts';
import { CallHeader, DeviceProblemNotices, HeaderWithPeople, SpeakerToggle } from './CallRoom.tsx';
import { CallStage } from './CallStage.tsx';
import type { CallsClient } from './callsClient.ts';
import type { ActiveCallSession } from './callSessionLogic.ts';
import { useFocusWhenShown } from './useFocusWhenShown.ts';

export interface CallOverlayProps {
  /** False while the call is minimised: the overlay stays mounted, out of sight and out of reach. */
  shown?: boolean;
  /** Transform that puts the overlay over the small video window, where it goes when minimised. */
  minimisedTo?: string;
  session: ActiveCallSession;
  selfId: string;
  client: CallsClient;
  busy: boolean;
  gridOnly: boolean;
  backCamera: boolean;
  problems: DeviceProblems;
  onToggleGrid: () => void;
  onBackCameraChange: (back: boolean) => void;
  onProblem: (kind: DeviceKind, problem?: DeviceProblem) => void;
  onDeviceError: (message: string) => void;
  onRingError: (error: unknown) => void;
  onMinimise: () => void;
  onLeave: () => void;
  onEnd: () => void;
}

/**
 * Full-screen call overlay portaled to document.body. Lives inside PersistentCallHost's
 * RoomContext so minimising never disconnects the room or interrupts remote audio.
 */
export function CallOverlay({
  shown = true,
  minimisedTo,
  session,
  selfId,
  client,
  busy,
  gridOnly,
  backCamera,
  problems,
  onToggleGrid,
  onBackCameraChange,
  onProblem,
  onDeviceError,
  onRingError,
  onMinimise,
  onLeave,
  onEnd,
}: CallOverlayProps) {
  const isVideo = session.callType === 'VIDEO';
  const phone = useMediaQuery(PHONE_MEDIA_QUERY);
  const screenShare = isVideo && canShareScreen();
  const micStartsOn = !session.join.participant.muted;

  const minimiseRef = useRef<HTMLButtonElement | null>(null);
  useFocusWhenShown(minimiseRef, shown);

  useEffect(() => {
    if (!shown) return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onMinimise();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onMinimise, shown]);

  const minimiseButton = (
    <button
      ref={minimiseRef}
      type="button"
      className="cu-call-minimise-btn"
      aria-label="Minimise call"
      title="Minimise"
      onClick={onMinimise}
    >
      <Icon name="minimize" size={20} />
    </button>
  );

  const content = (
    <div
      className={`cu-call-overlay${shown ? '' : ' is-away'}`}
      style={minimisedTo ? ({ '--call-away': minimisedTo } as CSSProperties) : undefined}
      inert={!shown}
      role="dialog"
      aria-modal="true"
      aria-label={`${isVideo ? 'Video' : 'Audio'} call with ${session.groupName}`}
      data-call-id={session.callId}
    >
      <div
        data-lk-theme="default"
        className={`lk-room-container cu-call-room${isVideo ? ' cu-call-room-video' : ' cu-call-room-audio'}`}
      >
        {isFlagOn('FEATURE_CALL_MEMBERS') ? (
          <HeaderWithPeople
            groupName={session.groupName}
            callType={session.callType}
            startedAt={session.join.call.startedAt}
            ringing={session.join.call.status === 'RINGING'}
            leading={minimiseButton}
            visible={shown}
            client={client}
            callId={session.callId}
            memberIds={session.memberIds}
            names={session.names}
            selfId={selfId}
            onRingError={onRingError}
          />
        ) : (
          <CallHeader
            groupName={session.groupName}
            callType={session.callType}
            startedAt={session.join.call.startedAt}
            ringing={session.join.call.status === 'RINGING'}
            leading={minimiseButton}
          />
        )}
        <DeviceProblemNotices problems={problems} onProblem={onProblem} />
        <CallStage
          selfId={selfId}
          names={session.names}
          isVideo={isVideo}
          gridOnly={gridOnly}
          backCamera={backCamera}
        />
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
                if (problem && source === Track.Source.Camera) onProblem('camera', problem);
                else if (problem && source === Track.Source.Microphone) onProblem('microphone', problem);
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
              <SwitchCameraButton
                backCamera={backCamera}
                onSwitched={onBackCameraChange}
                onDeviceError={onDeviceError}
              />
            )}
            {isVideo && <GridToggle gridOnly={gridOnly} onToggle={onToggleGrid} />}
            <SpeakerToggle isVideo={isVideo} micStartsOn={micStartsOn} onDeviceError={onDeviceError} />
          </div>
          <div className="cu-call-end-actions">
            <Button variant="secondary" onClick={onLeave} loading={busy}>
              Leave
            </Button>
            {session.canEnd && (
              <Button variant="danger" onClick={onEnd} disabled={busy}>
                End for everyone
              </Button>
            )}
          </div>
        </div>
      </div>
    </div>
  );

  return typeof document === 'undefined' ? content : createPortal(content, document.body);
}
