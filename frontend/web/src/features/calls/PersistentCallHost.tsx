import {
  LayoutContextProvider,
  RoomAudioRenderer,
  RoomContext,
  StartAudio,
  useConnectionState,
  useLocalParticipant,
  useParticipants,
} from '@livekit/components-react';
import '@livekit/components-styles';
import { ConnectionState, Room, RoomEvent, Track, type DisconnectReason, type LocalVideoTrack } from 'livekit-client';
import { useCallback, useEffect, useRef, useState, type MutableRefObject } from 'react';
import { classifyDeviceError, type DeviceKind, type DeviceProblem, type DeviceProblems } from './callDevices.ts';
import { resolveLiveKitUrl, useScreenWakeLock } from './callEnvironment.ts';
import { CallOverlay } from './CallOverlay.tsx';
import { MediaStateSync } from './CallRoom.tsx';
import { classifyDisconnect, type CallRoomDisconnect } from './callRoomLogic.ts';
import type { CallsClient } from './callsClient.ts';
import type {
  ActiveCallSession,
  CallConnectionStatus,
  CallRoomControls,
  CallRuntimeSnapshot,
  CallViewMode,
} from './callSessionLogic.ts';
import { MinimisedAudioBar, MinimisedVideoWindow } from './MinimisedCallView.tsx';
import type { UpdateMediaRequest } from './types.ts';
import { usePipPlacement } from './usePipPlacement.ts';
import './calls.css';

export interface PersistentCallHostProps {
  session: ActiveCallSession;
  selfId: string;
  viewMode: CallViewMode;
  busy: boolean;
  elapsedMs: number;
  client: CallsClient;
  controlsRef: MutableRefObject<CallRoomControls | null>;
  onSnapshot: (snapshot: CallRuntimeSnapshot) => void;
  onDisconnected: (why: CallRoomDisconnect) => void;
  onMediaChange: (request: UpdateMediaRequest) => void;
  onDeviceError: (message: string) => void;
  onRingError: (error: unknown) => void;
  onMinimise: () => void;
  onMaximise: () => void;
  onLeave: () => void;
  onEnd: () => void;
  onEndFromMinimised: () => void;
}

function mapConnectionStatus(state: ConnectionState): CallConnectionStatus {
  switch (state) {
    case ConnectionState.Connected:
      return 'connected';
    case ConnectionState.Reconnecting:
    case ConnectionState.SignalReconnecting:
      return 'reconnecting';
    case ConnectionState.Disconnected:
      return 'disconnected';
    default:
      return 'connecting';
  }
}

/**
 * Lazy-loaded LiveKit session owner rendered inside CallsProvider only while a call is active.
 * Keeps `livekit-client`, `@livekit/components-react`, and `@livekit/components-styles` out of
 * the main bundle until a call actually starts or joins.
 */
export default function PersistentCallHost({
  session,
  selfId,
  viewMode,
  busy,
  elapsedMs,
  client,
  controlsRef,
  onSnapshot,
  onDisconnected,
  onMediaChange,
  onDeviceError,
  onRingError,
  onMinimise,
  onMaximise,
  onLeave,
  onEnd,
  onEndFromMinimised,
}: PersistentCallHostProps) {
  const isVideo = session.callType === 'VIDEO';
  const full = viewMode === 'full';
  const pip = usePipPlacement();
  const [room] = useState(() => new Room());
  const [gridOnly, setGridOnly] = useState(false);
  const [backCamera, setBackCamera] = useState(false);
  const backCameraRef = useRef(false);
  const [problems, setProblems] = useState<DeviceProblems>(session.deviceProblems);
  const onDisconnectedRef = useRef(onDisconnected);
  const onDeviceErrorRef = useRef(onDeviceError);

  useEffect(() => {
    backCameraRef.current = backCamera;
  }, [backCamera]);

  useEffect(() => {
    onDisconnectedRef.current = onDisconnected;
  }, [onDisconnected]);

  useEffect(() => {
    onDeviceErrorRef.current = onDeviceError;
  }, [onDeviceError]);

  useScreenWakeLock(true);

  const setProblem = useCallback(
    (kind: DeviceKind, problem?: DeviceProblem) =>
      setProblems((before) => ({ ...before, [kind]: problem })),
    [],
  );

  // Connect once for this session; disconnect ONLY when this host unmounts (call ended/left/logout)
  // or when controlsRef.current.disconnect() is called explicitly. Navigation never unmounts it.
  useEffect(() => {
    let disposed = false;
    const serverUrl = resolveLiveKitUrl(session.join.url);
    const wantsAudio = !session.join.participant.muted;
    const wantsVideo = isVideo && session.join.participant.videoOn;

    const handleDisconnected = (reason?: DisconnectReason) => {
      if (disposed) return;
      onDisconnectedRef.current(classifyDisconnect(reason));
    };

    room.on(RoomEvent.Disconnected, handleDisconnected);

    controlsRef.current = {
      toggleMic: async () => {
        const next = !room.localParticipant.isMicrophoneEnabled;
        try {
          await room.localParticipant.setMicrophoneEnabled(next);
          if (next) setProblem('microphone');
        } catch (error) {
          const problem = classifyDeviceError(error);
          if (problem) setProblem('microphone', problem);
          else onDeviceErrorRef.current('Could not change the microphone.');
        }
      },
      toggleCamera: async () => {
        if (!isVideo) return;
        const next = !room.localParticipant.isCameraEnabled;
        try {
          await room.localParticipant.setCameraEnabled(next);
          if (next) setProblem('camera');
        } catch (error) {
          const problem = classifyDeviceError(error);
          if (problem) setProblem('camera', problem);
          else onDeviceErrorRef.current('Could not turn the camera on. Video may not be allowed in this call.');
        }
      },
      switchCamera: async () => {
        const track = room.localParticipant.getTrackPublication(Track.Source.Camera)?.track as
          | LocalVideoTrack
          | undefined;
        if (!track) return;
        const currentBack = backCameraRef.current;
        const facing = (back: boolean) => ({
          facingMode: back ? ('environment' as const) : ('user' as const),
        });
        try {
          await track.restartTrack(facing(!currentBack));
          setBackCamera(!currentBack);
        } catch {
          onDeviceErrorRef.current('Could not switch to the other camera.');
          await track.restartTrack(facing(currentBack)).catch(() => undefined);
        }
      },
      disconnect: () => {
        disposed = true;
        room.off(RoomEvent.Disconnected, handleDisconnected);
        void room.disconnect();
      },
    };

    (async () => {
      try {
        await room.connect(serverUrl, session.join.token);
      } catch {
        if (!disposed) {
          onDisconnectedRef.current('lost');
        }
        return;
      }
      if (disposed) return;

      // Enable mic and camera independently so a denied camera keeps audio-only working.
      if (wantsAudio) {
        try {
          await room.localParticipant.setMicrophoneEnabled(true);
        } catch (error) {
          if (!disposed) {
            setProblem('microphone', classifyDeviceError(error) ?? 'busy');
          }
        }
      }
      if (wantsVideo && !disposed) {
        try {
          await room.localParticipant.setCameraEnabled(true);
        } catch (error) {
          if (!disposed) {
            setProblem('camera', classifyDeviceError(error) ?? 'busy');
          }
        }
      }
    })();

    return () => {
      disposed = true;
      controlsRef.current = null;
      room.off(RoomEvent.Disconnected, handleDisconnected);
      void room.disconnect();
    };
  }, [controlsRef, isVideo, room, session.join.participant.muted, session.join.participant.videoOn, session.join.token, session.join.url, setProblem]);

  const handleToggleMic = useCallback(() => {
    void controlsRef.current?.toggleMic();
  }, [controlsRef]);

  return (
    <RoomContext.Provider value={room}>
      <LayoutContextProvider>
        <RoomSnapshotBridge backCamera={backCamera} onSnapshot={onSnapshot} />
        <MediaStateSync
          initial={{
            muted: session.join.participant.muted,
            videoOn: session.join.participant.videoOn,
          }}
          onChange={onMediaChange}
        />
        {/* Remote audio stays mounted regardless of full vs minimised view or current route. */}
        <RoomAudioRenderer />
        <StartAudio label="Click to allow call audio" className="cu-call-start-audio cu-call-start-audio-floating" />

        {/* Both views stay mounted and only one is shown: the <video> elements keep playing, and one
            view can turn into the other. */}
        <CallOverlay
          shown={full}
          minimisedTo={isVideo ? pip.awayTransform : undefined}
          session={session}
          selfId={selfId}
          client={client}
          busy={busy}
          gridOnly={gridOnly}
          backCamera={backCamera}
          problems={problems}
          onToggleGrid={() => setGridOnly((v) => !v)}
          onBackCameraChange={setBackCamera}
          onProblem={setProblem}
          onDeviceError={onDeviceError}
          onRingError={onRingError}
          onMinimise={onMinimise}
          onLeave={onLeave}
          onEnd={onEnd}
        />
        {isVideo ? (
          <MinimisedVideoWindow
            shown={!full}
            placement={pip}
            session={session}
            selfId={selfId}
            backCamera={backCamera}
            busy={busy}
            onMaximise={onMaximise}
            onToggleMic={handleToggleMic}
            onEnd={onEndFromMinimised}
          />
        ) : (
          <MinimisedAudioBar
            shown={!full}
            session={session}
            elapsedMs={elapsedMs}
            busy={busy}
            onMaximise={onMaximise}
            onToggleMic={handleToggleMic}
            onEnd={onEndFromMinimised}
          />
        )}
      </LayoutContextProvider>
    </RoomContext.Provider>
  );
}

function RoomSnapshotBridge({
  backCamera,
  onSnapshot,
}: {
  backCamera: boolean;
  onSnapshot: (snapshot: CallRuntimeSnapshot) => void;
}) {
  const { isMicrophoneEnabled, isCameraEnabled } = useLocalParticipant();
  const participants = useParticipants();
  const connectionState = useConnectionState();
  const connectionStatus = mapConnectionStatus(connectionState);
  const participantCount = participants.length;

  useEffect(() => {
    onSnapshot({
      connectionStatus,
      micOn: isMicrophoneEnabled,
      cameraOn: isCameraEnabled,
      participantCount,
      backCamera,
    });
  }, [backCamera, connectionStatus, isCameraEnabled, isMicrophoneEnabled, onSnapshot, participantCount]);

  return null;
}
