import { BRAND_NAME } from '../../shared/brand.ts';

/** Asking for the camera and microphone, and saying in plain words what to do when they do not work. */

export type DeviceKind = 'camera' | 'microphone';
export type DeviceProblem = 'blocked' | 'missing' | 'busy' | 'insecure';
export type DeviceProblems = Partial<Record<DeviceKind, DeviceProblem>>;

interface NavigatorLike {
  userAgent?: string;
  mediaDevices?: { getUserMedia?(constraints: MediaStreamConstraints): Promise<MediaStream> };
  permissions?: { query(descriptor: { name: string }): Promise<{ state: string }> };
}

const currentNavigator = () => (globalThis as { navigator?: NavigatorLike }).navigator;

/** What a getUserMedia error means; null for errors that are not about the device. */
export function classifyDeviceError(error: unknown): DeviceProblem | null {
  switch ((error as { name?: string } | null)?.name) {
    case 'NotAllowedError':
    case 'PermissionDeniedError':
    case 'SecurityError':
      return 'blocked';
    case 'NotFoundError':
    case 'DevicesNotFoundError':
    case 'OverconstrainedError':
      return 'missing';
    case 'NotReadableError':
    case 'TrackStartError':
    case 'AbortError':
      return 'busy';
    default:
      return null;
  }
}

async function permissionState(kind: DeviceKind, nav: NavigatorLike | undefined): Promise<string> {
  try {
    return (await nav?.permissions?.query({ name: kind }))?.state ?? 'unknown';
  } catch {
    return 'unknown'; // Browsers that do not know these permission names.
  }
}

/** Whether the browser is going to ask, so the page can say why first. */
export async function willAskForDevices(
  kinds: readonly DeviceKind[],
  nav: NavigatorLike | undefined = currentNavigator(),
): Promise<boolean> {
  if (!nav?.mediaDevices?.getUserMedia) return false;
  const states = await Promise.all(kinds.map((kind) => permissionState(kind, nav)));
  return states.some((state) => state !== 'granted' && state !== 'denied');
}

/** Has the browser ask for the devices and lets go of them again; returns what will not work. */
export async function askForDevices(
  kinds: readonly DeviceKind[],
  nav: NavigatorLike | undefined = currentNavigator(),
): Promise<DeviceProblems> {
  const problems: DeviceProblems = {};
  if (kinds.length === 0) return problems;
  if (!nav?.mediaDevices?.getUserMedia) {
    for (const kind of kinds) problems[kind] = 'insecure';
    return problems;
  }
  const open = async (wanted: readonly DeviceKind[]) => {
    const stream = await nav.mediaDevices!.getUserMedia!({
      audio: wanted.includes('microphone'),
      video: wanted.includes('camera'),
    });
    stream.getTracks().forEach((track) => track.stop());
  };
  try {
    await open(kinds); // One question for both.
    return problems;
  } catch (error) {
    if (kinds.length === 1) {
      problems[kinds[0]!] = classifyDeviceError(error) ?? 'busy';
      return problems;
    }
    // One of them failed, the error does not say which.
    for (const kind of kinds) {
      if (classifyDeviceError(error) === 'blocked' && (await permissionState(kind, nav)) !== 'granted') {
        problems[kind] = 'blocked'; // Already answered: do not ask again.
        continue;
      }
      try {
        await open([kind]);
      } catch (single) {
        problems[kind] = classifyDeviceError(single) ?? 'busy';
      }
    }
    return problems;
  }
}

/** Title and what to do, for the notice in the call. */
export function describeDeviceProblem(
  kinds: readonly DeviceKind[],
  problem: DeviceProblem,
  userAgent: string = currentNavigator()?.userAgent ?? '',
): { title: string; help: string } {
  const both = kinds.length > 1;
  const device = both ? 'camera and microphone' : kinds[0]!;
  const effect = both
    ? 'others cannot see or hear you'
    : device === 'camera'
      ? 'others see your initials'
      : 'others cannot hear you';
  switch (problem) {
    case 'blocked':
      return {
        title: `Your ${device} ${both ? 'are' : 'is'} blocked, so ${effect}`,
        help: /iPhone|iPad/.test(userAgent)
          ? `Tap the page settings button in the address bar, choose Website Settings, allow ${device}, then try again.`
          : `Select the icon to the left of the web address, allow ${device}, then try again.`,
      };
    case 'missing':
      return { title: `No ${device} found, so ${effect}`, help: `Connect ${both ? 'them' : 'one'}, then try again.` };
    case 'busy':
      return {
        title: `Your ${device} could not start, so ${effect}`,
        help: `Close other apps that use ${both ? 'them' : 'it'}, then try again.`,
      };
    case 'insecure':
      return {
        title: `Your ${device} cannot be used on this address, so ${effect}`,
        help: `Browsers allow calls only on a secure address. Open ${BRAND_NAME} with https:// and join again.`,
      };
  }
}
