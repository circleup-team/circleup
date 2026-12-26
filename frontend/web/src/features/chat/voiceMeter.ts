/** Listens to a microphone while it is recorded, to show the level and to notice one that gives no sound. */
export interface VoiceMeter {
  /** The loudest sample of the last moment, 0 to 1; null while the browser does not say. */
  peak: () => number | null;
  close: () => void;
}

/** A muted or dead microphone gives (nearly) nothing at all; even a quiet room is louder. */
export const SILENCE_PEAK = 0.001;

/** @returns null where the browser cannot measure; recording works without it */
export function measureStream(stream: MediaStream): VoiceMeter | null {
  if (typeof AudioContext === 'undefined') return null;
  try {
    const context = new AudioContext();
    const analyser = context.createAnalyser();
    analyser.fftSize = 16_384; // About a third of a second, so that no moment between two looks is missed.
    context.createMediaStreamSource(stream).connect(analyser);
    void context.resume().catch(() => undefined);
    const samples = new Float32Array(analyser.fftSize);
    return {
      peak: () => {
        if (context.state !== 'running') return null;
        analyser.getFloatTimeDomainData(samples);
        return samples.reduce((loudest, sample) => Math.max(loudest, Math.abs(sample)), 0);
      },
      close: () => void context.close().catch(() => undefined),
    };
  } catch {
    return null;
  }
}
