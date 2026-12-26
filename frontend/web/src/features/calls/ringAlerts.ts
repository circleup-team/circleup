import { callPath } from './callSignals.ts';
import type { IncomingCall } from './types.ts';
import { BRAND_NAME } from '../../shared/brand.ts';

/**
 * Ring alerts outside the page (D-14): a system notification while CircleUp is in the background,
 * a ringtone, a vibration on phones and a flashing tab title.
 *
 * Notifications go through a service worker ({@code public/ring-sw.js}) because Chrome on Android
 * has no {@code new Notification()}; desktop browsers without one fall back to the constructor.
 */

/** What the browser allows: {@code unsupported} when it has no Notification API or no secure context. */
export type RingAlertPermission = 'granted' | 'denied' | 'default' | 'unsupported';

/** What the user picked in a ring notification: its buttons, or the notification itself ({@code open}). */
export type RingAction = 'accept' | 'decline' | 'open';

export const RING_SW_PATH = '/ring-sw.js';
export const RING_ACTION_MESSAGE = 'circleup:ring-action';
export const OPEN_PATH_MESSAGE = 'circleup:open-path';
const RING_TAG_PREFIX = 'circleup-call-';
const MISSED_TAG_PREFIX = 'circleup-missed-';
const PROMPT_DISMISSED_KEY = 'circleup.ringAlerts.promptDismissed';
const SOUND_OFF_KEY = 'circleup.ringAlerts.soundOff';

export function ringTag(callId: string): string {
  return `${RING_TAG_PREFIX}${callId}`;
}

export function missedTag(callId: string): string {
  return `${MISSED_TAG_PREFIX}${callId}`;
}

/** Options for {@code showNotification}; {@code actions} only work through a service worker. */
export interface RingNotificationOptions {
  body: string;
  tag: string;
  icon?: string;
  badge?: string;
  requireInteraction?: boolean;
  renotify?: boolean;
  silent?: boolean;
  vibrate?: number[];
  actions?: { action: RingAction; title: string }[];
  data: { callId: string; kind: 'ring' | 'missed' | 'test'; url: string };
}

export interface RingNotification {
  title: string;
  options: RingNotificationOptions;
}

/** The system notification for a ring: who is calling which group, with Accept and Decline. */
export function buildRingNotification(
  call: Pick<IncomingCall, 'callId' | 'callType' | 'eventId'> & {
    callScope?: 'GROUP' | 'DIRECT';
    groupId?: string | null;
  },
  groupName?: string | null,
  callerName?: string | null,
): RingNotification {
  const isDirect = call.callScope === 'DIRECT' || call.groupId === null;
  const group = groupName?.trim() || 'your group';
  const caller = callerName?.trim() || (isDirect ? 'Someone' : 'A group member');
  const kind = call.callType === 'VIDEO' ? 'video' : 'audio';
  return {
    title: isDirect
      ? callerName?.trim()
        ? `Incoming ${kind} call · ${caller}`
        : `Incoming ${kind} call`
      : `Incoming ${kind} call · ${group}`,
    options: {
      body: isDirect
        ? `${caller} is calling you. Tap to answer.`
        : `${caller} is calling the group${call.eventId ? ' for an event' : ''}. Tap to answer.`,
      tag: ringTag(call.callId),
      icon: '/favicon.svg',
      badge: '/favicon.svg',
      requireInteraction: true,
      renotify: true,
      silent: false,
      vibrate: [500, 250, 500, 250, 500],
      actions: [
        { action: 'accept', title: 'Accept' },
        { action: 'decline', title: 'Decline' },
      ],
      data: { callId: call.callId, kind: 'ring', url: callPath(call.callId) },
    },
  };
}

/** Left behind when a ring stops unanswered while the page was in the background. */
export function buildMissedNotification(
  call: Pick<IncomingCall, 'callId' | 'groupId' | 'callScope'>,
  groupName?: string | null,
  message?: string | null,
  callerName?: string | null,
): RingNotification {
  const isDirect = call.callScope === 'DIRECT' || !call.groupId;
  const label = isDirect ? callerName?.trim() : groupName?.trim();
  const title = isDirect
    ? `Missed call${label ? ` · ${label}` : ''}`
    : `Missed group call${label ? ` · ${label}` : ''}`;
  const url =
    isDirect || !call.groupId ? '/calls' : `/groups/${encodeURIComponent(call.groupId)}`;
  return {
    title,
    options: {
      body: message?.trim() || 'The call ended before you answered.',
      tag: missedTag(call.callId),
      icon: '/favicon.svg',
      badge: '/favicon.svg',
      data: { callId: call.callId, kind: 'missed', url },
    },
  };
}

/** A notification to check alerts work on this device (the /calls page's "Send a test alert"). */
export function buildTestNotification(): RingNotification {
  return {
    title: `${BRAND_NAME} call alerts are on`,
    options: {
      body: `Incoming group calls will show like this when ${BRAND_NAME} is in the background.`,
      tag: 'circleup-test-alert',
      icon: '/favicon.svg',
      badge: '/favicon.svg',
      data: { callId: '', kind: 'test', url: '/calls' },
    },
  };
}

/** The flashing tab title while a call rings. */
export function ringDocumentTitle(call: Pick<IncomingCall, 'callType'>, groupName?: string | null): string {
  const kind = call.callType === 'VIDEO' ? 'video' : 'audio';
  return `Incoming ${kind} call${groupName?.trim() ? ` · ${groupName.trim()}` : ''}`;
}

/**
 * Whether the ring should also go to the system: only when the page cannot be seen or is not the
 * active window. In front of the user the full-screen ring is enough.
 */
export function shouldShowSystemRing(state: {
  permission: RingAlertPermission;
  hidden: boolean;
  focused: boolean;
}): boolean {
  return state.permission === 'granted' && (state.hidden || !state.focused);
}

/** A click relayed by the service worker, or {@code null} for any other message. */
export function parseRingActionMessage(data: unknown): { callId: string; action: RingAction } | null {
  if (!data || typeof data !== 'object') {
    return null;
  }
  const message = data as { type?: unknown; callId?: unknown; action?: unknown };
  if (message.type !== RING_ACTION_MESSAGE || typeof message.callId !== 'string' || !message.callId) {
    return null;
  }
  const action: RingAction = message.action === 'accept' || message.action === 'decline' ? message.action : 'open';
  return { callId: message.callId, action };
}

/**
 * A "go to this page" request from the service worker (missed-call click), or {@code null}.
 * Only same-site paths are accepted.
 */
export function parseOpenPathMessage(data: unknown): string | null {
  if (!data || typeof data !== 'object') {
    return null;
  }
  const message = data as { type?: unknown; path?: unknown };
  if (message.type !== OPEN_PATH_MESSAGE || typeof message.path !== 'string') {
    return null;
  }
  return /^\/(?!\/)/.test(message.path) ? message.path : null;
}

/** How to turn alerts on, for each permission state (shown on /calls). */
export function describeRingAlertPermission(permission: RingAlertPermission): string {
  switch (permission) {
    case 'granted':
      return `On. Incoming calls show as a system notification when ${BRAND_NAME} is in the background.`;
    case 'denied':
      return 'Blocked. Allow notifications for this site in your browser settings, then reload.';
    case 'unsupported':
      return `This browser cannot show notifications for this page. On iPhone, add ${BRAND_NAME} to the Home Screen first. Notifications also need HTTPS.`;
    default:
      return `Off. Turn them on to hear about calls while ${BRAND_NAME} is in the background.`;
  }
}

// ---------- Preferences ----------

interface PreferenceStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

function defaultStorage(): PreferenceStorage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

export function isRingPromptDismissed(storage: PreferenceStorage | null = defaultStorage()): boolean {
  try {
    return storage?.getItem(PROMPT_DISMISSED_KEY) === '1';
  } catch {
    return false;
  }
}

export function dismissRingPrompt(storage: PreferenceStorage | null = defaultStorage()): void {
  try {
    storage?.setItem(PROMPT_DISMISSED_KEY, '1');
  } catch {
    // Private mode: the prompt comes back next visit.
  }
}

export function isRingSoundOn(storage: PreferenceStorage | null = defaultStorage()): boolean {
  try {
    return storage?.getItem(SOUND_OFF_KEY) !== '1';
  } catch {
    return true;
  }
}

export function setRingSoundOn(on: boolean, storage: PreferenceStorage | null = defaultStorage()): void {
  try {
    if (on) storage?.removeItem(SOUND_OFF_KEY);
    else storage?.setItem(SOUND_OFF_KEY, '1');
  } catch {
    // Not saved; the choice lasts for this page.
  }
}

// ---------- System notifications ----------

interface NotificationLike {
  close(): void;
  onclick: ((event: unknown) => void) | null;
}

interface NotificationConstructorLike {
  new (title: string, options?: object): NotificationLike;
  readonly permission: string;
  requestPermission(): Promise<string>;
}

interface RegistrationLike {
  showNotification(title: string, options?: object): Promise<void>;
  getNotifications(filter?: { tag?: string }): Promise<NotificationLike[]>;
}

interface ServiceWorkerContainerLike {
  register(url: string, options?: { scope?: string }): Promise<RegistrationLike>;
  addEventListener(type: 'message', listener: (event: { data: unknown }) => void): void;
  removeEventListener(type: 'message', listener: (event: { data: unknown }) => void): void;
}

/** The browser objects the notifier uses; injectable for tests. */
export interface NotifierEnvironment {
  Notification?: NotificationConstructorLike;
  serviceWorker?: ServiceWorkerContainerLike;
  isSecureContext?: boolean;
  focusWindow?: () => void;
}

export interface SystemNotifier {
  permission(): RingAlertPermission;
  /** Must run from a click: browsers ignore or block permission requests made without one. */
  requestPermission(): Promise<RingAlertPermission>;
  show(notification: RingNotification): Promise<boolean>;
  close(tag: string): Promise<void>;
  /** Clicks on ring notifications and their Accept / Decline buttons. Returns the unsubscribe function. */
  onAction(listener: (callId: string, action: RingAction) => void): () => void;
  /** Clicks on a missed-call notification: the page to open. Returns the unsubscribe function. */
  onOpenPath(listener: (path: string) => void): () => void;
}

function browserEnvironment(): NotifierEnvironment {
  const g = globalThis as unknown as {
    Notification?: NotificationConstructorLike;
    navigator?: { serviceWorker?: ServiceWorkerContainerLike };
    isSecureContext?: boolean;
    focus?: () => void;
  };
  return {
    Notification: g.Notification,
    serviceWorker: g.navigator?.serviceWorker,
    isSecureContext: g.isSecureContext,
    focusWindow: typeof g.focus === 'function' ? () => g.focus?.() : undefined,
  };
}

/**
 * System notifications through the ring service worker, or {@code new Notification()} where no
 * service worker can be registered.
 */
export function createSystemNotifier(env: NotifierEnvironment = browserEnvironment()): SystemNotifier {
  const listeners = new Set<(callId: string, action: RingAction) => void>();
  const pathListeners = new Set<(path: string) => void>();
  const shown = new Map<string, NotificationLike>();
  let registration: Promise<RegistrationLike | null> | null = null;

  const emit = (callId: string, action: RingAction) => {
    for (const listener of Array.from(listeners)) listener(callId, action);
  };

  const supported = () => Boolean(env.Notification) && env.isSecureContext !== false;

  const permission = (): RingAlertPermission => {
    if (!supported()) return 'unsupported';
    const value = env.Notification!.permission;
    return value === 'granted' || value === 'denied' ? value : 'default';
  };

  const onMessage = (event: { data: unknown }) => {
    const parsed = parseRingActionMessage(event.data);
    if (parsed) {
      emit(parsed.callId, parsed.action);
      return;
    }
    const path = parseOpenPathMessage(event.data);
    if (path) {
      for (const listener of Array.from(pathListeners)) listener(path);
    }
  };

  const ensureRegistration = (): Promise<RegistrationLike | null> => {
    if (!registration) {
      const sw = env.serviceWorker;
      registration = sw
        ? sw.register(RING_SW_PATH, { scope: '/' }).then(
            (reg) => {
              sw.addEventListener('message', onMessage);
              return reg;
            },
            () => null,
          )
        : Promise.resolve(null);
    }
    return registration;
  };

  // Register early once allowed, so a ring that arrives in the background can be shown at once.
  if (permission() === 'granted') {
    void ensureRegistration();
  }

  return {
    permission,

    async requestPermission() {
      if (!supported()) return 'unsupported';
      try {
        await env.Notification!.requestPermission();
      } catch {
        // Old Safari takes a callback instead; the permission is read below either way.
      }
      const result = permission();
      if (result === 'granted') await ensureRegistration();
      return result;
    },

    async show(notification) {
      if (permission() !== 'granted') return false;
      const reg = await ensureRegistration();
      if (reg) {
        try {
          await reg.showNotification(notification.title, notification.options);
          return true;
        } catch {
          // Fall through to the page notification.
        }
      }
      try {
        // Page notifications have no action buttons; a click focuses the tab.
        const { actions: _actions, ...options } = notification.options;
        const page = new env.Notification!(notification.title, options);
        page.onclick = () => {
          env.focusWindow?.();
          page.close();
          emit(notification.options.data.callId, 'open');
        };
        shown.get(notification.options.tag)?.close();
        shown.set(notification.options.tag, page);
        return true;
      } catch {
        // Chrome on Android throws here: notifications there need the service worker.
        return false;
      }
    },

    async close(tag) {
      shown.get(tag)?.close();
      shown.delete(tag);
      if (!registration) return;
      const reg = await registration;
      if (!reg) return;
      try {
        for (const n of await reg.getNotifications({ tag })) n.close();
      } catch {
        // Nothing to close.
      }
    },

    onAction(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    onOpenPath(listener) {
      pathListeners.add(listener);
      return () => {
        pathListeners.delete(listener);
      };
    },
  };
}

// ---------- Ringtone ----------

interface AudioContextLike {
  readonly currentTime: number;
  readonly state: string;
  resume(): Promise<void>;
  createOscillator(): {
    type: string;
    frequency: { setValueAtTime(value: number, time: number): void };
    connect(node: unknown): void;
    start(time: number): void;
    stop(time: number): void;
  };
  createGain(): {
    gain: {
      setValueAtTime(value: number, time: number): void;
      linearRampToValueAtTime(value: number, time: number): void;
    };
    connect(node: unknown): void;
  };
  readonly destination: unknown;
}

export interface Ringtone {
  start(): void;
  stop(): void;
  /** Call from a click or key press so the browser lets the tone play later. */
  unlock(): void;
}

/** Ring pattern: two notes, then a pause; repeats every {@code RING_PERIOD_MS}. */
const RING_NOTES: readonly { freq: number; at: number; length: number }[] = [
  { freq: 880, at: 0, length: 0.32 },
  { freq: 660, at: 0.4, length: 0.32 },
  { freq: 880, at: 1.0, length: 0.32 },
  { freq: 660, at: 1.4, length: 0.32 },
];
export const RING_PERIOD_MS = 3_000;
const VIBRATE_PATTERN = [700, 300, 700];

export interface RingtoneEnvironment {
  createAudioContext?: () => AudioContextLike;
  vibrate?: (pattern: number[] | number) => boolean;
  setInterval?: (fn: () => void, ms: number) => unknown;
  clearInterval?: (handle: unknown) => void;
}

function browserRingtoneEnvironment(): RingtoneEnvironment {
  const g = globalThis as unknown as {
    AudioContext?: new () => AudioContextLike;
    webkitAudioContext?: new () => AudioContextLike;
    navigator?: { vibrate?: (pattern: number[] | number) => boolean };
  };
  const Ctor = g.AudioContext ?? g.webkitAudioContext;
  return {
    createAudioContext: Ctor ? () => new Ctor() : undefined,
    vibrate: g.navigator?.vibrate ? (pattern) => g.navigator!.vibrate!(pattern) : undefined,
  };
}

/**
 * A soft two-note ringtone made with Web Audio (no sound file to load) and a vibration on phones.
 * Browsers only play sound after the user has interacted with the page; until then it stays silent.
 */
export function createRingtone(env: RingtoneEnvironment = browserRingtoneEnvironment()): Ringtone {
  const setTimer = env.setInterval ?? ((fn: () => void, ms: number) => setInterval(fn, ms));
  const clearTimer = env.clearInterval ?? ((handle: unknown) => clearInterval(handle as ReturnType<typeof setInterval>));
  let context: AudioContextLike | null = null;
  let timer: unknown = null;

  const getContext = (): AudioContextLike | null => {
    if (!context && env.createAudioContext) {
      try {
        context = env.createAudioContext();
      } catch {
        context = null;
      }
    }
    return context;
  };

  const playOnce = () => {
    const ctx = getContext();
    if (ctx) {
      if (ctx.state === 'suspended') {
        ctx.resume().catch(() => undefined);
      }
      try {
        const base = ctx.currentTime + 0.05;
        for (const note of RING_NOTES) {
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = 'sine';
          osc.frequency.setValueAtTime(note.freq, base + note.at);
          gain.gain.setValueAtTime(0, base + note.at);
          gain.gain.linearRampToValueAtTime(0.18, base + note.at + 0.03);
          gain.gain.linearRampToValueAtTime(0, base + note.at + note.length);
          osc.connect(gain);
          gain.connect(ctx.destination);
          osc.start(base + note.at);
          osc.stop(base + note.at + note.length + 0.02);
        }
      } catch {
        // Audio unavailable: the ring stays visual.
      }
    }
    try {
      env.vibrate?.(VIBRATE_PATTERN);
    } catch {
      // No vibration motor or not allowed yet.
    }
  };

  return {
    start() {
      if (timer !== null) return;
      playOnce();
      timer = setTimer(playOnce, RING_PERIOD_MS);
    },
    stop() {
      if (timer !== null) {
        clearTimer(timer);
        timer = null;
      }
      try {
        env.vibrate?.(0);
      } catch {
        // ignore
      }
    },
    unlock() {
      const ctx = getContext();
      if (ctx && ctx.state === 'suspended') {
        ctx.resume().catch(() => undefined);
      }
    },
  };
}
