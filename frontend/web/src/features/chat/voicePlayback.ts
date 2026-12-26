/** Only one voice message plays at a time, in the whole app. */
let playing: HTMLAudioElement | null = null;

/** Starts this one and pauses the one before it. */
export function playVoice(audio: HTMLAudioElement): Promise<void> {
  if (playing !== audio) playing?.pause();
  playing = audio;
  return audio.play();
}

export function pauseVoicePlayback(): void {
  playing?.pause();
  playing = null;
}
