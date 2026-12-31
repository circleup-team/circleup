import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { Icon } from '../../components/ui/index.ts';
import { useAuth } from '../../shared/auth/index.ts';
import { decryptMediaBytes } from '../e2ee/cryptoMedia.ts';
import { resolveMediaUrl } from './mediaUrl.ts';
import type { ChatAttachmentDto } from './types.ts';
import { playVoice } from './voicePlayback.ts';
import { formatVoiceTime } from './voiceRecorder.ts';

/** Plays a voice message; the recording is loaded the first time it is played. */
export function VoiceMessage({ attachment }: { attachment: ChatAttachmentDto }) {
  const { authorizedFetch, apiBaseUrl } = useAuth();
  const durationMs = Math.max(1, attachment.durationMs ?? 1);
  const [state, setState] = useState<'paused' | 'loading' | 'playing'>('paused');
  const [positionMs, setPositionMs] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const urlRef = useRef<string | null>(null);
  const shownRef = useRef(true);

  useEffect(() => {
    shownRef.current = true;
    return () => {
      shownRef.current = false;
      audioRef.current?.pause();
      audioRef.current = null;
      if (urlRef.current) URL.revokeObjectURL(urlRef.current);
      urlRef.current = null;
    };
  }, []);

  async function load(): Promise<HTMLAudioElement | null> {
    if (audioRef.current) return audioRef.current;
    const response = await authorizedFetch(resolveMediaUrl(apiBaseUrl, attachment.url));
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    let blob: Blob;
    if (attachment.e2eeKeyB64 && attachment.e2eeIvB64) {
      const cipher = await response.arrayBuffer();
      const plain = await decryptMediaBytes(cipher, attachment.e2eeKeyB64, attachment.e2eeIvB64, attachment.e2eeSha256B64);
      blob = new Blob([plain], { type: attachment.contentType || 'audio/webm' });
    } else {
      blob = await response.blob();
    }
    if (!shownRef.current) return null;
    urlRef.current = URL.createObjectURL(blob);
    const audio = new Audio(urlRef.current);
    audio.onplay = () => setState('playing');
    audio.onpause = () => setState('paused');
    audio.ontimeupdate = () => setPositionMs(Math.min(durationMs, audio.currentTime * 1000));
    audio.onended = () => {
      audio.currentTime = 0;
      setPositionMs(0);
      setState('paused');
    };
    if (positionMs > 0) audio.currentTime = positionMs / 1000;
    audioRef.current = audio;
    return audio;
  }

  async function toggle() {
    if (state === 'loading') return;
    if (state === 'playing') {
      audioRef.current?.pause();
      return;
    }
    setError(null);
    setState('loading');
    try {
      const audio = await load();
      if (audio) await playVoice(audio);
    } catch (err) {
      if (!shownRef.current) return;
      setState('paused');
      // Paused again before it began, or the browser wants one more tap now that it is loaded.
      const name = (err as { name?: string } | null)?.name;
      if (name === 'AbortError' || name === 'NotAllowedError') return;
      setError(name === 'NotSupportedError' ? 'This browser cannot play it' : 'Could not load it, try again');
    }
  }

  function seek(ms: number) {
    setPositionMs(ms);
    if (audioRef.current) audioRef.current.currentTime = ms / 1000;
  }

  const time = positionMs > 0 || state === 'playing' ? positionMs : durationMs;
  return (
    <div className="cu-chat-voice">
      <button
        type="button"
        className="cu-chat-voice-play"
        aria-label={state === 'playing' ? 'Pause voice message' : 'Play voice message'}
        aria-busy={state === 'loading'}
        onClick={() => void toggle()}
      >
        <Icon name={state === 'playing' ? 'pause' : 'play'} size={22} />
      </button>
      <div className="cu-chat-voice-track">
        <input
          type="range"
          aria-label="Position in the voice message"
          aria-valuetext={`${formatVoiceTime(positionMs)} of ${formatVoiceTime(durationMs)}`}
          min={0}
          max={durationMs}
          step={100}
          value={Math.round(positionMs)}
          style={{ '--played': `${(positionMs / durationMs) * 100}%` } as CSSProperties}
          onChange={(event) => seek(Number(event.target.value))}
        />
        <span role={error ? 'alert' : undefined}>{error ?? (state === 'loading' ? 'Loading…' : formatVoiceTime(time))}</span>
      </div>
    </div>
  );
}
