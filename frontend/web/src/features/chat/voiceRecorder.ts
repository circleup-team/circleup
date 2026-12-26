import { classifyDeviceError, describeDeviceProblem } from '../calls/callDevices.ts';
import { measureStream, SILENCE_PEAK, type VoiceMeter } from './voiceMeter.ts';
import { BRAND_NAME } from '../../shared/brand.ts';

/** The longest voice message Chat Service takes; recording stops by itself there. */
export const MAX_VOICE_MS = 5 * 60 * 1000;
/** Anything shorter is a slip of the finger. */
export const MIN_VOICE_MS = 500;

/** MP4 first: every browser plays it. Firefox records only Ogg and WebM. */
const FORMATS = ['audio/mp4;codecs=mp4a.40.2', 'audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4'];
const BITS_PER_SECOND = 64_000; // Five minutes stay far below the 10 MB limit.

export interface VoiceClip {
  file: File;
  durationMs: number;
  /** The microphone gave nothing but silence the whole time. */
  silent: boolean;
}

/** The browser parts used here, so tests can stand in for them. */
export interface VoiceEnvironment {
  getUserMedia?: (constraints: MediaStreamConstraints) => Promise<MediaStream>;
  Recorder?: typeof MediaRecorder;
  now: () => number;
  userAgent?: string;
  measure?: (stream: MediaStream) => VoiceMeter | null;
}

export function browserVoiceEnvironment(): VoiceEnvironment {
  return {
    getUserMedia: navigator.mediaDevices?.getUserMedia?.bind(navigator.mediaDevices),
    Recorder: globalThis.MediaRecorder,
    now: () => performance.now(),
    userAgent: navigator.userAgent,
    measure: measureStream,
  };
}

/** "0:07", "4:59". */
export function formatVoiceTime(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

/** What to tell someone whose microphone cannot be used. */
export function describeVoiceProblem(error: unknown, userAgent = ''): string {
  const problem = classifyDeviceError(error) ?? 'busy';
  const title = {
    blocked: 'Your microphone is blocked.',
    missing: 'No microphone found.',
    busy: 'Your microphone could not start.',
    insecure: '',
  }[problem];
  return `${title} ${describeDeviceProblem(['microphone'], problem, userAgent).help}`;
}

/** One recording: from asking for the microphone until it is stopped or thrown away. */
export class VoiceRecording {
  private readonly recorder: MediaRecorder;
  private readonly stream: MediaStream;
  private readonly env: VoiceEnvironment;
  private readonly startedAt: number;
  private readonly chunks: Blob[] = [];
  private readonly finished: Promise<VoiceClip>;
  private readonly meter: VoiceMeter | null;
  private endedAt: number | null = null;
  private loudest: number | null = null;

  /**
   * @param microphoneId the microphone to use if it is still there; otherwise the browser chooses
   * @throws Error with a message for the user when recording is not possible
   */
  static async start(
    env: VoiceEnvironment = browserVoiceEnvironment(),
    microphoneId: string | null = null,
  ): Promise<VoiceRecording> {
    if (!env.getUserMedia) {
      throw new Error(`Browsers allow recording only on a secure address. Open ${BRAND_NAME} with https:// and try again.`);
    }
    const { Recorder } = env;
    const format = Recorder && FORMATS.find((type) => Recorder.isTypeSupported(type));
    if (!format) throw new Error('This browser cannot record voice messages.');
    let stream: MediaStream;
    try {
      stream = await env.getUserMedia({ audio: microphoneId ? { deviceId: { ideal: microphoneId } } : true });
    } catch (error) {
      throw new Error(describeVoiceProblem(error, env.userAgent), { cause: error });
    }
    try {
      return new VoiceRecording(new Recorder(stream, { mimeType: format, audioBitsPerSecond: BITS_PER_SECOND }), stream, env);
    } catch (error) {
      stream.getTracks().forEach((track) => track.stop());
      throw new Error('Your microphone could not start. Try again.', { cause: error });
    }
  }

  private constructor(recorder: MediaRecorder, stream: MediaStream, env: VoiceEnvironment) {
    this.recorder = recorder;
    this.stream = stream;
    this.env = env;
    this.finished = new Promise((resolve) => {
      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) this.chunks.push(event.data);
      };
      // Also when the microphone is unplugged: what was said until then is kept.
      recorder.onstop = () => {
        const durationMs = this.elapsedMs();
        this.level(); // A last look, for a recording shorter than the time between two.
        const silent = this.silent;
        this.release();
        const type = recorder.mimeType.split(';')[0] || 'audio/webm';
        resolve({ file: new File(this.chunks, 'voice-message', { type }), durationMs, silent });
      };
    });
    this.meter = env.measure?.(stream) ?? null;
    recorder.start();
    this.startedAt = env.now();
  }

  elapsedMs(): number {
    return Math.min(MAX_VOICE_MS, Math.round((this.endedAt ?? this.env.now()) - this.startedAt));
  }

  /** How loud it is right now, 0 to 1; call it often, silence is told from what it has seen. */
  level(): number {
    const peak = this.meter?.peak() ?? null;
    if (peak !== null) this.loudest = Math.max(this.loudest ?? 0, peak);
    return peak ?? 0;
  }

  /** Nothing heard so far. False when the browser cannot tell. */
  get silent(): boolean {
    return this.loudest !== null && this.loudest < SILENCE_PEAK;
  }

  /** The microphone in use, as in {@code listMicrophones}. */
  get microphoneId(): string | null {
    return this.stream.getAudioTracks()[0]?.getSettings().deviceId ?? null;
  }

  /** Whether the recorder still runs; it can also end on its own. */
  get active(): boolean {
    return this.recorder.state !== 'inactive';
  }

  stop(): Promise<VoiceClip> {
    if (this.active) {
      this.endedAt = this.env.now();
      this.recorder.stop();
    }
    return this.finished;
  }

  /** Turns the microphone off and forgets what was recorded. */
  cancel(): void {
    void this.stop();
    this.release();
  }

  private release(): void {
    this.endedAt ??= this.env.now();
    this.meter?.close();
    this.stream.getTracks().forEach((track) => track.stop());
  }
}
