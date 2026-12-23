import { useEffect, useState } from 'react';

/**
 * Browser and device helpers for the call screen (D-14): which LiveKit address to use, whether
 * screen sharing exists, phone-size layout, and keeping the screen on during a call.
 */

interface LocationLike {
  protocol: string;
  host: string;
}

function currentLocation(): LocationLike | undefined {
  const loc = (globalThis as { location?: LocationLike }).location;
  return loc && typeof loc.host === 'string' && loc.host ? loc : undefined;
}

/** Reads {@code VITE_LIVEKIT_URL} when set. */
export function resolveLiveKitUrlOverride(): string | undefined {
  const value =
    typeof import.meta !== 'undefined' && import.meta.env ? (import.meta.env.VITE_LIVEKIT_URL as unknown) : undefined;
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

/**
 * The LiveKit address the browser connects to. Call Service returns {@code LIVEKIT_WS_URL}
 * ({@code ws://localhost:7880} on a laptop), which a phone cannot reach and which an HTTPS page may
 * not open. {@code VITE_LIVEKIT_URL} replaces it: a full {@code ws(s)://} address, or a path such
 * as {@code /livekit} that the page's own server proxies to LiveKit (see {@code npm run dev:lan}).
 * A path gets the page's host, over {@code wss} on an HTTPS page.
 */
export function resolveLiveKitUrl(
  joinUrl: string,
  override: string | undefined = resolveLiveKitUrlOverride(),
  location: LocationLike | undefined = currentLocation(),
): string {
  const chosen = override?.trim() || joinUrl.trim();
  if (chosen.startsWith('/') && !chosen.startsWith('//')) {
    if (!location) return joinUrl;
    const scheme = location.protocol === 'https:' ? 'wss' : 'ws';
    return `${scheme}://${location.host}${chosen.replace(/\/+$/, '')}`;
  }
  return chosen.replace(/^http(s?):\/\//i, 'ws$1://');
}

/**
 * Whether this browser can share its screen. Phone browsers (Safari on iPhone, Chrome on Android)
 * have no {@code getDisplayMedia}, so the button is hidden there instead of failing.
 */
export function canShareScreen(nav: unknown = (globalThis as { navigator?: unknown }).navigator): boolean {
  const mediaDevices = (nav as { mediaDevices?: { getDisplayMedia?: unknown } } | undefined)?.mediaDevices;
  return typeof mediaDevices?.getDisplayMedia === 'function';
}

/** Matches the phone breakpoint used across the app's CSS. */
export const PHONE_MEDIA_QUERY = '(max-width: 640px)';

/** Whether a CSS media query matches, kept current as the window changes. */
export function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function' ? window.matchMedia(query).matches : false,
  );
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return undefined;
    const list = window.matchMedia(query);
    const update = () => setMatches(list.matches);
    update();
    list.addEventListener('change', update);
    return () => list.removeEventListener('change', update);
  }, [query]);
  return matches;
}

export interface MediaDeviceLike {
  deviceId: string;
  kind: string;
  label: string;
}

export interface SpeakerRoutes {
  /** Which device list switches the route: outputs where the browser offers them, else inputs. */
  kind: 'audiooutput' | 'audioinput';
  speakerId: string;
  earpieceId: string;
  /** A Bluetooth / wired / USB headset is connected: leave the route alone unless asked. */
  headset: boolean;
}

const SPEAKER_LABEL = /speaker/i;
const EARPIECE_LABEL = /earpiece|receiver|handset/i;
const HEADSET_LABEL = /bluetooth|wired|usb|headphone/i;

/**
 * Finds the loudspeaker and earpiece routes a phone browser offers. Chrome on Android lists them as
 * microphones ("Speakerphone", "Headset earpiece"): opening one also moves the call's sound to it,
 * because Android pairs the in and out route of a call. A browser that lists them as outputs is
 * switched with those instead. Returns null when both are not there (desktops, Safari on iPhone).
 */
export function findSpeakerRoutes(devices: readonly MediaDeviceLike[]): SpeakerRoutes | null {
  const headset = devices.some((d) => d.kind !== 'videoinput' && HEADSET_LABEL.test(d.label));
  for (const kind of ['audiooutput', 'audioinput'] as const) {
    const ofKind = devices.filter((d) => d.kind === kind && d.deviceId && d.deviceId !== 'default');
    const speaker = ofKind.find((d) => SPEAKER_LABEL.test(d.label) && !EARPIECE_LABEL.test(d.label));
    const earpiece = ofKind.find((d) => EARPIECE_LABEL.test(d.label));
    if (speaker && earpiece) {
      return { kind, speakerId: speaker.deviceId, earpieceId: earpiece.deviceId, headset };
    }
  }
  return null;
}

interface WakeLockSentinelLike {
  release(): Promise<void>;
  addEventListener?(type: 'release', listener: () => void): void;
}

/**
 * Keeps the screen on while {@code active} (a phone would otherwise dim and lock mid-call). The
 * browser drops the lock when the page is hidden, so it is taken again when the page comes back.
 * Does nothing where the Screen Wake Lock API is missing.
 */
export function useScreenWakeLock(active: boolean): void {
  useEffect(() => {
    const wakeLock = (globalThis as { navigator?: { wakeLock?: { request(type: 'screen'): Promise<WakeLockSentinelLike> } } })
      .navigator?.wakeLock;
    if (!active || !wakeLock || typeof document === 'undefined') return undefined;

    let sentinel: WakeLockSentinelLike | null = null;
    let stopped = false;

    const acquire = async () => {
      if (stopped || sentinel || document.visibilityState !== 'visible') return;
      try {
        const lock = await wakeLock.request('screen');
        if (stopped) {
          void lock.release().catch(() => undefined);
          return;
        }
        sentinel = lock;
        lock.addEventListener?.('release', () => {
          if (sentinel === lock) sentinel = null;
        });
      } catch {
        // Battery saver or no permission: the call goes on without it.
      }
    };

    const onVisibility = () => void acquire();
    void acquire();
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      stopped = true;
      document.removeEventListener('visibilitychange', onVisibility);
      if (sentinel) {
        void sentinel.release().catch(() => undefined);
        sentinel = null;
      }
    };
  }, [active]);
}
