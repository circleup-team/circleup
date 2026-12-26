import { useCallback, useEffect, useRef, useState } from 'react';
import { MAX_VOICE_MS, MIN_VOICE_MS, VoiceRecording, type VoiceClip } from './voiceRecorder.ts';
import { listMicrophones, savedMicrophone, saveMicrophone, type Microphone } from './voiceMicrophones.ts';
import { pauseVoicePlayback } from './voicePlayback.ts';

/** `ready`: recorded (stopped at the limit, or sending failed) and waiting to be sent or deleted. */
export type VoicePhase = 'idle' | 'starting' | 'recording' | 'ready' | 'sending';

/** How long nothing may be heard before the user is told. */
const SILENCE_NOTICE_MS = 1500;
export const SILENT_CLIP =
  'Nothing was heard, so it was not sent. Check that your microphone is not muted, or record again and choose another one.';

/** What the composer needs to record and send a voice message. */
export interface VoiceControls {
  phase: VoicePhase;
  elapsedMs: number;
  /** How loud the microphone is right now, 0 to 1. */
  level?: number;
  /** Nothing has come from the microphone since the recording began. */
  silent?: boolean;
  microphones?: Microphone[];
  microphoneId?: string | null;
  /** Starts the recording again with another microphone and remembers it. */
  onMicrophone?: (id: string) => void;
  onStart: () => void;
  onSend: () => void;
  onCancel: () => void;
}

export interface VoiceRecorderOptions {
  /** False when the user may not write here (any more); a running recording is then thrown away. */
  enabled: boolean;
  /**
   * Uploads and sends; the clip is kept for another try when it rejects.
   *
   * @param clientMessageId the same for every try, so that the message is stored once
   */
  send: (clip: VoiceClip, clientMessageId: string) => Promise<void>;
  /** A problem in plain words; null when there is none any more. */
  onError: (message: string | null) => void;
}

export function useVoiceRecorder({ enabled, send, onError }: VoiceRecorderOptions): VoiceControls {
  const [phase, setPhase] = useState<VoicePhase>('idle');
  const [elapsedMs, setElapsedMs] = useState(0);
  const [level, setLevel] = useState(0);
  const [silent, setSilent] = useState(false);
  const [microphones, setMicrophones] = useState<Microphone[]>([]);
  const [microphoneId, setMicrophoneId] = useState<string | null>(null);
  const recordingRef = useRef<VoiceRecording | null>(null);
  const clientMessageIdRef = useRef('');
  // Goes up on every start and cancel: an answer for an older number comes too late.
  const attemptRef = useRef(0);

  const discard = useCallback(() => {
    attemptRef.current += 1;
    recordingRef.current?.cancel();
    recordingRef.current = null;
    setPhase('idle');
    setElapsedMs(0);
    setSilent(false);
  }, []);

  useEffect(() => {
    if (!enabled) discard();
  }, [enabled, discard]);

  // Leaving the chat turns the microphone off.
  useEffect(
    () => () => {
      attemptRef.current += 1;
      recordingRef.current?.cancel();
      recordingRef.current = null;
    },
    [],
  );

  useEffect(() => {
    if (phase !== 'recording') return undefined;
    const timer = setInterval(() => {
      const recording = recordingRef.current;
      if (!recording) return;
      setElapsedMs(recording.elapsedMs());
      setLevel(recording.level());
      setSilent(recording.silent && recording.elapsedMs() >= SILENCE_NOTICE_MS);
      if (!recording.active || recording.elapsedMs() >= MAX_VOICE_MS) {
        void recording.stop();
        setPhase('ready');
      }
    }, 100);
    return () => clearInterval(timer);
  }, [phase]);

  async function start(microphone = savedMicrophone()) {
    if (!enabled) return;
    const attempt = ++attemptRef.current;
    onError(null);
    pauseVoicePlayback();
    setElapsedMs(0);
    setSilent(false);
    setLevel(0);
    setPhase('starting');
    try {
      const recording = await VoiceRecording.start(undefined, microphone);
      if (attempt !== attemptRef.current) {
        recording.cancel();
        return;
      }
      recordingRef.current = recording;
      clientMessageIdRef.current = crypto.randomUUID();
      setMicrophoneId(recording.microphoneId);
      setPhase('recording');
      void listMicrophones().then((found) => {
        if (attempt === attemptRef.current) setMicrophones(found);
      });
    } catch (error) {
      if (attempt !== attemptRef.current) return;
      setPhase('idle');
      onError(error instanceof Error ? error.message : 'Your microphone could not start.');
    }
  }

  async function sendRecording() {
    const recording = recordingRef.current;
    if (!recording || (phase !== 'recording' && phase !== 'ready')) return;
    const attempt = attemptRef.current;
    onError(null);
    setPhase('sending');
    const clip = await recording.stop();
    if (attempt !== attemptRef.current) return;
    setElapsedMs(clip.durationMs);
    if (clip.durationMs < MIN_VOICE_MS || clip.file.size === 0) {
      discard();
      onError('That was too short. Record for a moment, then send.');
      return;
    }
    if (clip.silent) {
      discard();
      onError(SILENT_CLIP);
      return;
    }
    try {
      await send(clip, clientMessageIdRef.current);
      if (attempt === attemptRef.current) discard();
    } catch (error) {
      if (attempt !== attemptRef.current) return;
      setPhase('ready');
      onError(error instanceof Error ? error.message : 'Unable to send the voice message.');
    }
  }

  return {
    phase,
    elapsedMs,
    level,
    silent,
    microphones,
    microphoneId,
    onMicrophone: (id) => {
      saveMicrophone(id);
      recordingRef.current?.cancel();
      recordingRef.current = null;
      void start(id);
    },
    onStart: () => {
      if (phase === 'idle') void start();
    },
    onSend: () => void sendRecording(),
    onCancel: () => {
      onError(null);
      discard();
    },
  };
}
