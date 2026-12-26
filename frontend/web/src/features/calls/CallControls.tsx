import { useLocalParticipant, useParticipants } from '@livekit/components-react';
import { Track, type LocalVideoTrack } from 'livekit-client';
import { useEffect, useState } from 'react';
import { Button } from '../../components/ui/index.ts';
import { describeDeviceProblem, type DeviceKind, type DeviceProblems } from './callDevices.ts';
import { useMediaQuery } from './callEnvironment.ts';

/** Front / back camera, on touch devices with two cameras. */
export function SwitchCameraButton({
  backCamera,
  onSwitched,
  onDeviceError,
}: {
  backCamera: boolean;
  onSwitched: (backCamera: boolean) => void;
  onDeviceError: (message: string) => void;
}) {
  const { localParticipant, isCameraEnabled } = useLocalParticipant();
  const touch = useMediaQuery('(pointer: coarse)');
  const [cameras, setCameras] = useState(0);
  const [busy, setBusy] = useState(false);

  // Counted again when the camera comes on: before permission some browsers list only one.
  useEffect(() => {
    let cancelled = false;
    navigator.mediaDevices
      ?.enumerateDevices()
      .then((devices) => {
        if (!cancelled) setCameras(devices.filter(({ kind }) => kind === 'videoinput').length);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [isCameraEnabled]);

  if (!touch || cameras < 2 || !isCameraEnabled) return null;

  async function switchCamera() {
    const track = localParticipant.getTrackPublication(Track.Source.Camera)?.track as LocalVideoTrack | undefined;
    if (!track) return;
    setBusy(true);
    const facing = (back: boolean) => ({ facingMode: back ? ('environment' as const) : ('user' as const) });
    try {
      await track.restartTrack(facing(!backCamera));
      onSwitched(!backCamera);
    } catch {
      onDeviceError('Could not switch to the other camera.');
      await track.restartTrack(facing(backCamera)).catch(() => undefined);
    } finally {
      setBusy(false);
    }
  }

  return (
    <button
      type="button"
      className="lk-button"
      aria-label="Switch camera"
      title={backCamera ? 'Use the front camera' : 'Use the back camera'}
      disabled={busy}
      onClick={() => void switchCamera()}
    >
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M4 11a8 8 0 0 1 14-4.500L20 8.500M20 4v4.500h-4.500M20 13a8 8 0 0 1-14 4.500L4 15.500M4 20v-4.500h4.500" />
      </svg>
    </button>
  );
}

/** Switches between showing the speaker large and everyone the same size; needs three people. */
export function GridToggle({ gridOnly, onToggle }: { gridOnly: boolean; onToggle: () => void }) {
  if (useParticipants().length < 3) return null;
  return (
    <button
      type="button"
      className="lk-button"
      aria-label="Grid view"
      aria-pressed={gridOnly}
      title={gridOnly ? 'Show whoever talks large' : 'Show everyone the same size'}
      onClick={onToggle}
    >
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" aria-hidden="true">
        <path d="M4 4.500h6.500V11H4zM13.500 4.500H20V11h-6.500zM4 13.500h6.500V20H4zM13.500 13.500H20V20h-6.500z" />
      </svg>
    </button>
  );
}

/** What does not work and what to do about it, until it works or is put away. */
export function DeviceNotices({
  problems,
  onDismiss,
  onRetry,
}: {
  problems: DeviceProblems;
  onDismiss: (kinds: readonly DeviceKind[]) => void;
  onRetry: (kinds: readonly DeviceKind[]) => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const failing = (['camera', 'microphone'] as const).filter((kind) => problems[kind]);
  if (failing.length === 0) return null;
  // One notice when both have the same problem: a phone has little room.
  const groups = problems.camera === problems.microphone ? [failing] : failing.map((kind) => [kind]);
  return (
    <div className="cu-call-notices">
      {groups.map((kinds) => {
        const problem = problems[kinds[0]!]!;
        const { title, help } = describeDeviceProblem(kinds, problem);
        return (
          <div key={kinds.join()} className="cu-call-notice" role="status">
            <div>
              <strong>{title}</strong>
              <p>{help}</p>
            </div>
            <div className="cu-call-notice-actions">
              <Button variant="secondary" size="sm" onClick={() => onDismiss(kinds)}>
                Not now
              </Button>
              {problem !== 'insecure' && (
                <Button
                  size="sm"
                  loading={busy}
                  onClick={() => {
                    setBusy(true);
                    void onRetry(kinds).finally(() => setBusy(false));
                  }}
                >
                  Try again
                </Button>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}
