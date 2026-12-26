import { Icon } from '../../components/ui/index.ts';
import type { VoiceControls } from './useVoiceRecorder.ts';
import { formatVoiceTime, MAX_VOICE_MS } from './voiceRecorder.ts';

/** Takes the place of the message box while a voice message is recorded. */
export function VoiceComposer({ voice }: { voice: VoiceControls }) {
  const { phase, elapsedMs, level = 0, silent = false, microphones = [] } = voice;
  const busy = phase === 'starting' || phase === 'sending';
  const status = {
    idle: '',
    starting: 'Waiting for the microphone…',
    recording: 'Recording',
    ready: elapsedMs >= MAX_VOICE_MS ? 'Stopped at 5 minutes' : 'Ready to send',
    sending: 'Sending…',
  }[phase];
  return (
    <>
    {phase === 'recording' && silent && (
      <div className="cu-chat-rec-silent" role="alert">
        <span>We can’t hear you. Check that your microphone is not muted{microphones.length > 1 ? ', or use another one:' : '.'}</span>
        {microphones.length > 1 && (
          <select
            aria-label="Microphone"
            value={voice.microphoneId ?? ''}
            onChange={(event) => voice.onMicrophone?.(event.target.value)}
          >
            {!microphones.some((microphone) => microphone.id === voice.microphoneId) && (
              <option value={voice.microphoneId ?? ''}>Choose a microphone</option>
            )}
            {microphones.map((microphone) => (
              <option key={microphone.id} value={microphone.id}>{microphone.label}</option>
            ))}
          </select>
        )}
      </div>
    )}
    <div className="cu-chat-composer-row" role="group" aria-label="Voice message">
      <div className="cu-chat-composer-box cu-chat-recording">
        <button
          type="button"
          className="cu-icon-btn"
          aria-label="Delete recording"
          disabled={phase === 'sending'}
          onClick={voice.onCancel}
        >
          <Icon name="trash" size={22} />
        </button>
        <span className={phase === 'recording' ? 'cu-chat-rec-dot cu-chat-rec-dot-on' : 'cu-chat-rec-dot'} aria-hidden="true" />
        <span className="cu-chat-rec-time" role="timer">
          {formatVoiceTime(elapsedMs)}
        </span>
        {phase === 'recording' && (
          <span className="cu-chat-rec-level" aria-hidden="true">
            {/* The square root makes quiet speech visible too. */}
            <span style={{ transform: `scaleX(${Math.min(1, Math.sqrt(level)).toFixed(2)})` }} />
          </span>
        )}
        <span className="cu-chat-rec-status" role="status">
          {status}
        </span>
      </div>
      <button
        type="button"
        className="cu-chat-send"
        aria-label="Send voice message"
        aria-busy={busy}
        disabled={busy}
        onClick={voice.onSend}
      >
        <Icon name="send" size={26} />
      </button>
    </div>
    </>
  );
}
