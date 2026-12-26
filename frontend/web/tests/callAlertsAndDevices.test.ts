import assert from 'node:assert/strict';
import test from 'node:test';
import { canShareScreen, findSpeakerRoutes, resolveLiveKitUrl } from '../src/features/calls/callEnvironment.ts';
import { buildNotificationsSocketUrl } from '../src/features/calls/callSignals.ts';
import {
  buildMissedNotification,
  buildRingNotification,
  buildTestNotification,
  createRingtone,
  createSystemNotifier,
  describeRingAlertPermission,
  dismissRingPrompt,
  isRingPromptDismissed,
  isRingSoundOn,
  missedTag,
  parseOpenPathMessage,
  parseRingActionMessage,
  RING_ACTION_MESSAGE,
  RING_PERIOD_MS,
  RING_SW_PATH,
  ringDocumentTitle,
  ringTag,
  setRingSoundOn,
  shouldShowSystemRing,
  type NotifierEnvironment,
} from '../src/features/calls/ringAlerts.ts';

const CALL_ID = '33333333-3333-4333-8333-333333333333';
const GROUP_ID = '22222222-2222-4222-8222-222222222222';

class MemoryStorage {
  private readonly store = new Map<string, string>();
  getItem(key: string): string | null {
    return this.store.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.store.set(key, value);
  }
  removeItem(key: string): void {
    this.store.delete(key);
  }
}

// ---------- Notification content ----------

test('ring notification names the group and caller, has Accept / Decline and opens the call', () => {
  const ring = buildRingNotification({ callId: CALL_ID, callType: 'VIDEO', eventId: null }, 'Weekend Trekkers', 'Arjun Mehta');
  assert.equal(ring.title, 'Incoming video call · Weekend Trekkers');
  assert.equal(ring.options.body, 'Arjun Mehta is calling the group. Tap to answer.');
  assert.equal(ring.options.tag, ringTag(CALL_ID));
  assert.equal(ring.options.requireInteraction, true, 'stays until answered');
  assert.equal(ring.options.renotify, true);
  assert.deepEqual(
    ring.options.actions?.map((a) => a.action),
    ['accept', 'decline'],
  );
  assert.deepEqual(ring.options.data, { callId: CALL_ID, kind: 'ring', url: `/calls/${CALL_ID}` });

  const fallback = buildRingNotification({ callId: CALL_ID, callType: 'AUDIO', eventId: 'e-1' }, '  ', null);
  assert.equal(fallback.title, 'Incoming audio call · your group');
  assert.match(fallback.options.body, /^A group member is calling the group for an event\./);
});

test('missed and test notifications', () => {
  const missed = buildMissedNotification({ callId: CALL_ID, groupId: GROUP_ID }, 'Weekend Trekkers', 'Nobody answered');
  assert.equal(missed.title, 'Missed group call · Weekend Trekkers');
  assert.equal(missed.options.body, 'Nobody answered');
  assert.equal(missed.options.tag, missedTag(CALL_ID));
  assert.notEqual(missed.options.tag, ringTag(CALL_ID), 'does not replace the ring by tag');
  assert.equal(missed.options.data.url, `/groups/${GROUP_ID}`);
  assert.equal(missed.options.requireInteraction, undefined);

  assert.equal(buildMissedNotification({ callId: CALL_ID, groupId: GROUP_ID }).title, 'Missed group call');
  const directMissed = buildMissedNotification(
    { callId: CALL_ID, groupId: null, callScope: 'DIRECT' },
    null,
    'Missed call',
    'Arjun Mehta',
  );
  assert.equal(directMissed.title, 'Missed call · Arjun Mehta');
  assert.equal(directMissed.options.data.url, '/calls');
  const directRing = buildRingNotification(
    { callId: CALL_ID, callType: 'AUDIO', eventId: null, callScope: 'DIRECT', groupId: null },
    null,
    'Arjun Mehta',
  );
  assert.equal(directRing.title, 'Incoming audio call · Arjun Mehta');
  assert.equal(directRing.options.body, 'Arjun Mehta is calling you. Tap to answer.');
  assert.equal(buildTestNotification().options.data.kind, 'test');
});

test('tab title while ringing', () => {
  assert.equal(ringDocumentTitle({ callType: 'VIDEO' }, 'Weekend Trekkers'), 'Incoming video call · Weekend Trekkers');
  assert.equal(ringDocumentTitle({ callType: 'AUDIO' }, null), 'Incoming audio call');
});

test('the ring goes to the system only when allowed and the page is out of sight', () => {
  assert.equal(shouldShowSystemRing({ permission: 'granted', hidden: true, focused: false }), true);
  assert.equal(shouldShowSystemRing({ permission: 'granted', hidden: false, focused: false }), true, 'other window focused');
  assert.equal(shouldShowSystemRing({ permission: 'granted', hidden: false, focused: true }), false, 'ring screen is enough');
  assert.equal(shouldShowSystemRing({ permission: 'default', hidden: true, focused: false }), false);
  assert.equal(shouldShowSystemRing({ permission: 'denied', hidden: true, focused: false }), false);
  assert.equal(shouldShowSystemRing({ permission: 'unsupported', hidden: true, focused: false }), false);
});

test('service worker messages: ring actions and same-site paths only', () => {
  assert.deepEqual(parseRingActionMessage({ type: RING_ACTION_MESSAGE, callId: CALL_ID, action: 'accept' }), {
    callId: CALL_ID,
    action: 'accept',
  });
  assert.deepEqual(parseRingActionMessage({ type: RING_ACTION_MESSAGE, callId: CALL_ID, action: 'weird' }), {
    callId: CALL_ID,
    action: 'open',
  });
  assert.equal(parseRingActionMessage({ type: 'other', callId: CALL_ID }), null);
  assert.equal(parseRingActionMessage({ type: RING_ACTION_MESSAGE, callId: '' }), null);
  assert.equal(parseRingActionMessage(null), null);

  assert.equal(parseOpenPathMessage({ type: 'circleup:open-path', path: `/groups/${GROUP_ID}` }), `/groups/${GROUP_ID}`);
  assert.equal(parseOpenPathMessage({ type: 'circleup:open-path', path: '//evil.example/x' }), null);
  assert.equal(parseOpenPathMessage({ type: 'circleup:open-path', path: 'https://evil.example' }), null);
  assert.equal(parseOpenPathMessage({ type: RING_ACTION_MESSAGE, path: '/calls' }), null);
});

test('each permission state says what to do', () => {
  assert.match(describeRingAlertPermission('granted'), /^On\./);
  assert.match(describeRingAlertPermission('denied'), /browser settings/);
  assert.match(describeRingAlertPermission('unsupported'), /Home Screen/);
  assert.match(describeRingAlertPermission('default'), /Turn them on/);
});

test('prompt and ringtone preferences are remembered', () => {
  const storage = new MemoryStorage();
  assert.equal(isRingPromptDismissed(storage), false);
  dismissRingPrompt(storage);
  assert.equal(isRingPromptDismissed(storage), true);

  assert.equal(isRingSoundOn(storage), true, 'on by default');
  setRingSoundOn(false, storage);
  assert.equal(isRingSoundOn(storage), false);
  setRingSoundOn(true, storage);
  assert.equal(isRingSoundOn(storage), true);
  assert.equal(isRingSoundOn(null), true, 'no storage: on');
});

// ---------- System notifier ----------

interface FakeShown {
  title: string;
  options: Record<string, unknown>;
  closed: boolean;
}

function fakeEnvironment(opts: { permission?: string; withServiceWorker?: boolean; constructorThrows?: boolean; secure?: boolean }) {
  const swShown: FakeShown[] = [];
  const pageShown: (FakeShown & { onclick: ((e: unknown) => void) | null })[] = [];
  const registered: string[] = [];
  let messageListener: ((event: { data: unknown }) => void) | null = null;
  let focused = 0;
  const state = { permission: opts.permission ?? 'default', nextPermission: 'granted' };

  class FakeNotification {
    static get permission() {
      return state.permission;
    }
    static async requestPermission() {
      state.permission = state.nextPermission;
      return state.permission;
    }
    onclick: ((e: unknown) => void) | null = null;
    constructor(title: string, options: Record<string, unknown>) {
      if (opts.constructorThrows) throw new TypeError('Illegal constructor');
      const entry = { title, options, closed: false, onclick: null as ((e: unknown) => void) | null };
      pageShown.push(entry);
      // Mirror onclick onto the record so the test can click it.
      Object.defineProperty(this, 'onclick', {
        get: () => entry.onclick,
        set: (fn) => {
          entry.onclick = fn;
        },
      });
      this.close = () => {
        entry.closed = true;
      };
    }
    close() {}
  }

  const registration = {
    async showNotification(title: string, options: Record<string, unknown>) {
      swShown.push({ title, options, closed: false });
    },
    async getNotifications(filter?: { tag?: string }) {
      return swShown
        .filter((n) => !n.closed && (!filter?.tag || n.options.tag === filter.tag))
        .map((n) => ({
          onclick: null,
          close: () => {
            n.closed = true;
          },
        }));
    },
  };

  const env: NotifierEnvironment = {
    Notification: FakeNotification as unknown as NotifierEnvironment['Notification'],
    isSecureContext: opts.secure ?? true,
    focusWindow: () => {
      focused += 1;
    },
    serviceWorker: opts.withServiceWorker
      ? {
          async register(url: string) {
            registered.push(url);
            return registration;
          },
          addEventListener(_type: 'message', listener: (event: { data: unknown }) => void) {
            messageListener = listener;
          },
          removeEventListener() {
            messageListener = null;
          },
        }
      : undefined,
  };

  return {
    env,
    state,
    swShown,
    pageShown,
    registered,
    post: (data: unknown) => messageListener?.({ data }),
    focusedCount: () => focused,
  };
}

test('notifier reports unsupported without the Notification API or outside HTTPS', async () => {
  const none = createSystemNotifier({});
  assert.equal(none.permission(), 'unsupported');
  assert.equal(await none.requestPermission(), 'unsupported');
  assert.equal(await none.show(buildTestNotification()), false);

  const insecure = createSystemNotifier(fakeEnvironment({ permission: 'granted', secure: false }).env);
  assert.equal(insecure.permission(), 'unsupported');
});

test('notifier asks for permission, registers the ring service worker and shows through it', async () => {
  const fake = fakeEnvironment({ withServiceWorker: true });
  const notifier = createSystemNotifier(fake.env);
  assert.equal(notifier.permission(), 'default');
  assert.equal(await notifier.show(buildTestNotification()), false, 'nothing before permission');
  assert.deepEqual(fake.registered, [], 'no service worker before permission');

  assert.equal(await notifier.requestPermission(), 'granted');
  assert.deepEqual(fake.registered, [RING_SW_PATH]);

  const ring = buildRingNotification({ callId: CALL_ID, callType: 'VIDEO', eventId: null }, 'Weekend Trekkers', 'Arjun');
  assert.equal(await notifier.show(ring), true);
  assert.equal(fake.swShown.length, 1);
  assert.equal(fake.swShown[0].title, ring.title);
  assert.ok(Array.isArray(fake.swShown[0].options.actions), 'service worker notifications keep their buttons');

  await notifier.close(ringTag(CALL_ID));
  assert.equal(fake.swShown[0].closed, true);

  const actions: string[] = [];
  const paths: string[] = [];
  const offAction = notifier.onAction((callId, action) => actions.push(`${callId}:${action}`));
  const offPath = notifier.onOpenPath((path) => paths.push(path));
  fake.post({ type: RING_ACTION_MESSAGE, callId: CALL_ID, action: 'decline' });
  fake.post({ type: 'circleup:open-path', path: '/groups/x' });
  fake.post({ type: 'unrelated' });
  assert.deepEqual(actions, [`${CALL_ID}:decline`]);
  assert.deepEqual(paths, ['/groups/x']);
  offAction();
  offPath();
  fake.post({ type: RING_ACTION_MESSAGE, callId: CALL_ID, action: 'accept' });
  assert.equal(actions.length, 1, 'unsubscribed');
});

test('notifier registers the service worker up front when already allowed', async () => {
  const fake = fakeEnvironment({ permission: 'granted', withServiceWorker: true });
  createSystemNotifier(fake.env);
  await Promise.resolve();
  assert.deepEqual(fake.registered, [RING_SW_PATH]);
});

test('without a service worker the page notification is used, without buttons; a click focuses the tab', async () => {
  const fake = fakeEnvironment({ permission: 'granted' });
  const notifier = createSystemNotifier(fake.env);
  const opened: string[] = [];
  notifier.onAction((callId, action) => opened.push(`${callId}:${action}`));

  const ring = buildRingNotification({ callId: CALL_ID, callType: 'AUDIO', eventId: null });
  assert.equal(await notifier.show(ring), true);
  assert.equal(fake.pageShown.length, 1);
  assert.equal(fake.pageShown[0].options.actions, undefined, 'page notifications cannot have actions');

  fake.pageShown[0].onclick?.({});
  assert.equal(fake.focusedCount(), 1);
  assert.deepEqual(opened, [`${CALL_ID}:open`]);

  await notifier.show(ring);
  await notifier.close(ringTag(CALL_ID));
  assert.equal(fake.pageShown[1].closed, true);
});

test('Chrome on Android without the service worker: show reports failure instead of throwing', async () => {
  const fake = fakeEnvironment({ permission: 'granted', constructorThrows: true });
  const notifier = createSystemNotifier(fake.env);
  assert.equal(await notifier.show(buildTestNotification()), false);
});

test('a denied permission request stays denied', async () => {
  const fake = fakeEnvironment({ withServiceWorker: true });
  fake.state.nextPermission = 'denied';
  const notifier = createSystemNotifier(fake.env);
  assert.equal(await notifier.requestPermission(), 'denied');
  assert.deepEqual(fake.registered, []);
});

// ---------- Ringtone ----------

function fakeAudio(initialState = 'running') {
  const log = { oscillators: 0, resumed: 0, intervals: [] as number[], cleared: 0, vibrations: [] as unknown[] };
  const param = { setValueAtTime() {}, linearRampToValueAtTime() {} };
  const context = {
    currentTime: 0,
    state: initialState,
    destination: {},
    async resume() {
      log.resumed += 1;
      context.state = 'running';
    },
    createOscillator() {
      log.oscillators += 1;
      return { type: '', frequency: param, connect() {}, start() {}, stop() {} };
    },
    createGain() {
      return { gain: param, connect() {} };
    },
  };
  let tick: (() => void) | null = null;
  const ringtone = createRingtone({
    createAudioContext: () => context,
    vibrate: (pattern) => {
      log.vibrations.push(pattern);
      return true;
    },
    setInterval: (fn, ms) => {
      tick = fn;
      log.intervals.push(ms);
      return 1;
    },
    clearInterval: () => {
      log.cleared += 1;
      tick = null;
    },
  });
  return { ringtone, log, context, tick: () => tick?.() };
}

test('ringtone plays a two-note pattern, repeats, vibrates, and stops', () => {
  const { ringtone, log, tick } = fakeAudio();
  ringtone.start();
  assert.equal(log.oscillators, 4, 'four notes per ring');
  assert.deepEqual(log.intervals, [RING_PERIOD_MS]);
  assert.deepEqual(log.vibrations, [[700, 300, 700]]);

  ringtone.start();
  assert.equal(log.intervals.length, 1, 'start is idempotent');

  tick();
  assert.equal(log.oscillators, 8, 'repeats every period');

  ringtone.stop();
  assert.equal(log.cleared, 1);
  assert.deepEqual(log.vibrations.at(-1), 0, 'vibration cancelled');
  ringtone.stop();
  assert.equal(log.cleared, 1);
});

test('ringtone unlock resumes a suspended audio context; no Web Audio is silent, not an error', () => {
  const { ringtone, log } = fakeAudio('suspended');
  ringtone.unlock();
  assert.equal(log.resumed, 1);

  const silent = createRingtone({ setInterval: () => 1, clearInterval: () => undefined });
  assert.doesNotThrow(() => {
    silent.unlock();
    silent.start();
    silent.stop();
  });
});

// ---------- Phones on the LAN ----------

test('LiveKit address: VITE_LIVEKIT_URL path uses the page host, wss on HTTPS', () => {
  const https = { protocol: 'https:', host: '192.168.0.193:5173' };
  const http = { protocol: 'http:', host: 'localhost:5173' };
  assert.equal(resolveLiveKitUrl('ws://localhost:7880', '/livekit', https), 'wss://192.168.0.193:5173/livekit');
  assert.equal(resolveLiveKitUrl('ws://localhost:7880', '/livekit/', http), 'ws://localhost:5173/livekit');
  assert.equal(resolveLiveKitUrl('ws://localhost:7880', 'wss://lk.example.com', https), 'wss://lk.example.com');
  assert.equal(resolveLiveKitUrl('ws://localhost:7880', undefined, https), 'ws://localhost:7880', 'no override: as given');
  assert.equal(resolveLiveKitUrl('https://lk.example.com', undefined, https), 'wss://lk.example.com');
  assert.equal(resolveLiveKitUrl('ws://localhost:7880', '/livekit', undefined), 'ws://localhost:7880', 'no page: as given');
});

test('notification socket with a relative API base uses the page host over wss', () => {
  assert.equal(
    buildNotificationsSocketUrl('/api/v1', 'tok', undefined, '192.168.0.193:5173'),
    'wss://192.168.0.193:5173/ws/notifications?token=tok',
  );
  assert.equal(
    buildNotificationsSocketUrl('https://localhost:9443/api/v1', 'tok', undefined, '192.168.0.193:5173'),
    'wss://localhost:9443/ws/notifications?token=tok',
    'absolute base unchanged',
  );
});

test('screen sharing is offered only where getDisplayMedia exists', () => {
  assert.equal(canShareScreen({ mediaDevices: { getDisplayMedia: () => undefined } }), true);
  assert.equal(canShareScreen({ mediaDevices: { getUserMedia: () => undefined } }), false, 'phone browsers');
  assert.equal(canShareScreen({}), false);
  assert.equal(canShareScreen(undefined), false);
});

test('findSpeakerRoutes finds the loudspeaker and earpiece a phone browser offers', () => {
  const dev = (kind: string, deviceId: string, label: string) => ({ kind, deviceId, label });

  // Chrome on Android: routes are listed as microphones.
  const android = [
    dev('audioinput', 'default', 'Default'),
    dev('audioinput', 'spk', 'Speakerphone'),
    dev('audioinput', 'ear', 'Headset earpiece'),
    dev('videoinput', 'cam', 'camera2 1, facing front'),
    dev('audiooutput', 'default', 'Default'),
  ];
  assert.deepEqual(findSpeakerRoutes(android), { kind: 'audioinput', speakerId: 'spk', earpieceId: 'ear', headset: false });

  // A headset is plugged in: still offered, but flagged so video calls do not force the speaker.
  assert.equal(findSpeakerRoutes([...android, dev('audioinput', 'bt', 'Bluetooth headset')])?.headset, true);

  // A browser that lists them as outputs is switched with the outputs.
  assert.deepEqual(
    findSpeakerRoutes([dev('audiooutput', 'o1', 'Earpiece'), dev('audiooutput', 'o2', 'Speaker'), ...android]),
    { kind: 'audiooutput', speakerId: 'o2', earpieceId: 'o1', headset: false },
  );

  // Desktops (no earpiece), Safari on iPhone (no labels / routes), and no permission yet: no button.
  assert.equal(findSpeakerRoutes([dev('audiooutput', 'x', 'Speakers (Realtek(R) Audio)'), dev('audioinput', 'm', 'Microphone Array')]), null);
  assert.equal(findSpeakerRoutes([dev('audioinput', 'a', 'iPhone Microphone')]), null);
  assert.equal(findSpeakerRoutes([dev('audioinput', '', ''), dev('audiooutput', '', '')]), null);
  assert.equal(findSpeakerRoutes([]), null);
});
