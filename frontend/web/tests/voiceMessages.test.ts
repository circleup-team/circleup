import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer, type ViteDevServer } from 'vite';
import type { ChatMessageDto } from '../src/features/chat/index.ts';
import {
  describeVoiceProblem,
  formatVoiceTime,
  MAX_VOICE_MS,
  VoiceRecording,
  type VoiceEnvironment,
} from '../src/features/chat/voiceRecorder.ts';

const GROUP = '22222222-2222-4222-8222-222222222222';
const ME = '11111111-1111-4111-8111-111111111111';
const RAVI = '44444444-4444-4444-8444-444444444444';

const VOICE: ChatMessageDto = {
  messageId: 'm-1', groupId: GROUP, senderId: RAVI, type: 'VOICE', body: null,
  createdAt: '2026-12-24T09:00:00Z', deleted: false,
  attachment: {
    attachmentId: 'a-1', kind: 'VOICE', fileName: 'voice-message.webm', contentType: 'audio/webm',
    sizeBytes: 9000, url: '/api/v1/chat-attachments/a-1', durationMs: 65_400,
  },
};

/** A microphone and recorder that do what the test says. */
function fakeBrowser(supported: string) {
  const state = { now: 1000, micOn: false, mimeType: '' };
  class Recorder {
    static isTypeSupported = (type: string) => type.startsWith(supported);
    state = 'inactive';
    mimeType: string;
    ondataavailable: ((event: { data: Blob }) => void) | null = null;
    onstop: (() => void) | null = null;
    constructor(_stream: unknown, options: { mimeType: string }) {
      this.mimeType = options.mimeType;
      state.mimeType = options.mimeType;
    }
    start() {
      this.state = 'recording';
    }
    stop() {
      this.state = 'inactive';
      queueMicrotask(() => {
        this.ondataavailable?.({ data: new Blob(['sound']) });
        this.onstop?.();
      });
    }
  }
  const env = {
    getUserMedia: async () => {
      state.micOn = true;
      return { getTracks: () => [{ stop: () => (state.micOn = false) }] };
    },
    Recorder,
    now: () => state.now,
  } as unknown as VoiceEnvironment;
  return { state, env };
}

test('a recording keeps its length and type, and turns the microphone off', async () => {
  const { state, env } = fakeBrowser('audio/webm');
  const recording = await VoiceRecording.start(env);
  assert.equal(state.micOn, true);
  state.now += 4_200;
  assert.equal(recording.elapsedMs(), 4_200);
  const stopped = recording.stop();
  state.now += 900; // The recorder needs a moment to finish.
  const clip = await stopped;
  assert.equal(clip.durationMs, 4_200);
  assert.equal(clip.file.type, 'audio/webm');
  assert.ok(clip.file.size > 0);
  assert.equal(state.micOn, false);
  assert.equal(await recording.stop(), clip, 'stopping again gives the same clip');
  assert.equal(clip.silent, false, 'nobody measured, so nothing is claimed');
});

test('knows a microphone that gives no sound from one that does', async () => {
  const { env } = fakeBrowser('audio/webm');
  const measured = (peaks: (number | null)[]) => {
    let closed = false;
    const meter = { peak: () => peaks.shift() ?? null, close: () => (closed = true) };
    return { env: { ...env, measure: () => meter } as VoiceEnvironment, isClosed: () => closed };
  };
  const muted = measured([0, 0, 0]);
  const silent = await VoiceRecording.start(muted.env);
  assert.equal(silent.silent, false, 'not before the first look');
  silent.level();
  assert.equal(silent.silent, true);
  assert.equal((await silent.stop()).silent, true);
  assert.equal(muted.isClosed(), true);

  const speaking = await VoiceRecording.start(measured([0, 0.2, 0]).env);
  speaking.level();
  assert.equal(speaking.level(), 0.2);
  assert.equal((await speaking.stop()).silent, false);

  const unknown = await VoiceRecording.start(measured([null]).env);
  unknown.level();
  assert.equal((await unknown.stop()).silent, false);
});

test('uses the chosen microphone', async () => {
  const { env } = fakeBrowser('audio/webm');
  const asked: MediaStreamConstraints[] = [];
  const spied = { ...env, getUserMedia: (c: MediaStreamConstraints) => (asked.push(c), env.getUserMedia!(c)) };
  await VoiceRecording.start(spied);
  await VoiceRecording.start(spied, 'usb-mic');
  assert.deepEqual(asked, [{ audio: true }, { audio: { deviceId: { ideal: 'usb-mic' } } }]);
});

test('MP4 is chosen where the browser has it, and the length never passes the limit', async () => {
  const { state, env } = fakeBrowser('audio/');
  const recording = await VoiceRecording.start(env);
  assert.match(state.mimeType, /^audio\/mp4/);
  state.now += MAX_VOICE_MS + 800;
  assert.equal((await recording.stop()).durationMs, MAX_VOICE_MS);
});

test('throwing a recording away turns the microphone off at once', async () => {
  const { state, env } = fakeBrowser('audio/ogg');
  (await VoiceRecording.start(env)).cancel();
  assert.equal(state.micOn, false);
});

test('says in plain words why recording is not possible', async () => {
  const { env } = fakeBrowser('audio/');
  const refused = (name: string) => ({
    ...env,
    getUserMedia: async () => Promise.reject(Object.assign(new Error(name), { name })),
  });
  await assert.rejects(VoiceRecording.start(refused('NotAllowedError')), /microphone is blocked.*allow microphone/);
  await assert.rejects(VoiceRecording.start(refused('NotFoundError')), /No microphone found/);
  await assert.rejects(VoiceRecording.start({ ...env, getUserMedia: undefined }), /https:\/\//);
  await assert.rejects(VoiceRecording.start({ ...env, Recorder: undefined }), /cannot record/);
  await assert.rejects(VoiceRecording.start(fakeBrowser('video/').env), /cannot record/);
  assert.match(describeVoiceProblem({ name: 'NotAllowedError' }, 'iPhone'), /Website Settings/);
});

test('shows the time as minutes and seconds', () => {
  assert.deepEqual([0, 7_900, 65_400, MAX_VOICE_MS].map(formatVoiceTime), ['0:00', '0:07', '1:05', '5:00']);
});

let vite: ViteDevServer;

test.before(async () => {
  vite = await createServer({
    server: { middlewareMode: true },
    appType: 'custom',
    optimizeDeps: { noDiscovery: true },
  });
});

test.after(async () => {
  await vite.close();
});

async function render(overrides: Record<string, unknown> = {}): Promise<string> {
  const { ChatView, DEFAULT_CHAT_RULES } = await vite.ssrLoadModule('/src/features/chat/index.ts');
  const { AuthContext } = await vite.ssrLoadModule('/src/shared/auth/authContext.ts');
  const noop = () => undefined;
  const props = {
    messages: [VOICE],
    namesById: new Map([[RAVI, 'Ravi Kumar']]),
    currentUserId: ME,
    rules: DEFAULT_CHAT_RULES,
    status: 'live',
    draft: '',
    onDraftChange: noop,
    onSend: noop,
    onReply: noop,
    ...overrides,
  };
  const auth = { apiBaseUrl: 'https://localhost:9443/api/v1', authorizedFetch: async () => new Response() };
  return renderToStaticMarkup(
    React.createElement(AuthContext.Provider, { value: auth }, React.createElement(ChatView, props)),
  );
}

const controls = (phase: string, elapsedMs = 0) => ({
  phase, elapsedMs, onStart: () => undefined, onSend: () => undefined, onCancel: () => undefined,
});

test('a voice message shows a player with its length', async () => {
  const html = await render();
  assert.match(html, /aria-label="Play voice message"/);
  assert.match(html, /aria-valuetext="0:00 of 1:05"/);
  assert.match(html, /<span>1:05<\/span>/);
});

test('a reply to a voice message says what it answers', async () => {
  const reply: ChatMessageDto = {
    ...VOICE, messageId: 'm-2', type: 'TEXT', body: 'Heard it', attachment: null,
    replyTo: { messageId: 'm-1', senderId: RAVI, body: 'Voice message', deleted: false },
  };
  assert.match(await render({ messages: [VOICE, reply] }), /<strong>Ravi Kumar<\/strong><span>Voice message<\/span>/);
  assert.match(await render({ replyingTo: VOICE }), /<strong>Reply to Ravi Kumar<\/strong><span>Voice message<\/span>/);
});

test('the microphone shows only while there is nothing to send, and never without the feature', async () => {
  const mic = /aria-label="Record a voice message"/;
  assert.match(await render({ voice: controls('idle') }), mic);
  assert.doesNotMatch(await render({ voice: controls('idle'), draft: 'Hi' }), mic);
  const off = await render();
  assert.doesNotMatch(off, mic);
  assert.match(off, /aria-label="Send message"/);
});

test('recording takes the place of the message box, with the time, delete and send', async () => {
  const html = await render({ voice: controls('recording', 65_400) });
  assert.match(html, /role="timer">1:05</);
  assert.match(html, /aria-label="Delete recording"/);
  assert.match(html, /aria-label="Send voice message"/);
  assert.doesNotMatch(html, /<textarea/);
  assert.match(await render({ voice: controls('ready', MAX_VOICE_MS) }), /Stopped at 5 minutes/);
  assert.match(await render({ voice: controls('sending') }), /aria-label="Send voice message"[^>]*disabled/);
  const readOnly = await render({ voice: controls('recording'), readOnlyReason: 'You blocked this person.' });
  assert.doesNotMatch(readOnly, /Send voice message/);
});

test('says while recording that nothing is heard, and offers the other microphones', async () => {
  const microphones = [{ id: 'a', label: 'Laptop' }, { id: 'b', label: 'Headset' }];
  const quiet = { ...controls('recording', 2_000), silent: true, microphones, microphoneId: 'a' };
  const html = await render({ voice: quiet });
  assert.match(html, /role="alert">.*We can’t hear you/);
  assert.match(html, /<option value="a" selected="">Laptop<\/option><option value="b">Headset<\/option>/);
  assert.doesNotMatch(await render({ voice: { ...quiet, microphones: [] } }), /<select/);
  assert.doesNotMatch(await render({ voice: { ...quiet, silent: false } }), /hear you/);
});
