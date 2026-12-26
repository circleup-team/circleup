const STORAGE_KEY = 'circleup-microphone';

export interface Microphone {
  id: string;
  label: string;
}

/** The microphone chosen before on this device; null for the browser's own choice. */
export function savedMicrophone(): string | null {
  try {
    return localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

export function saveMicrophone(id: string): void {
  try {
    localStorage.setItem(STORAGE_KEY, id);
  } catch {
    // Without storage it is asked again next time.
  }
}

/** Names are there only once the user has allowed the microphone. */
export async function listMicrophones(): Promise<Microphone[]> {
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    return devices
      .filter((device) => device.kind === 'audioinput' && device.deviceId)
      .filter((device) => device.deviceId !== 'default' && device.deviceId !== 'communications')
      .map((device, index) => ({ id: device.deviceId, label: device.label || `Microphone ${index + 1}` }));
  } catch {
    return [];
  }
}
