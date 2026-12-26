import { useEffect, useState } from 'react';
import { RING_SW_PATH } from '../../features/calls/ringAlerts.ts';

export interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

let deferredPrompt: BeforeInstallPromptEvent | null = null;
const listeners = new Set<() => void>();
let initialized = false;

function notify() {
  for (const listener of Array.from(listeners)) {
    listener();
  }
}

export function isStandaloneApp(): boolean {
  if (typeof window === 'undefined') return false;
  const displayStandalone = window.matchMedia?.('(display-mode: standalone)').matches ?? false;
  const iosStandalone = Boolean((window.navigator as { standalone?: boolean }).standalone);
  return displayStandalone || iosStandalone;
}

export function canInstallApp(): boolean {
  return Boolean(deferredPrompt) && !isStandaloneApp();
}

export function subscribeInstallAvailability(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export async function promptInstallApp(): Promise<'accepted' | 'dismissed' | 'unavailable'> {
  if (!deferredPrompt) return 'unavailable';
  const promptEvent = deferredPrompt;
  deferredPrompt = null;
  notify();
  try {
    await promptEvent.prompt();
    const choice = await promptEvent.userChoice;
    return choice.outcome;
  } catch {
    return 'dismissed';
  }
}

/**
 * Wires up PWA installability using the existing root service worker (`/ring-sw.js`) so call
 * notifications and app installation share one worker without conflicting scopes.
 */
export function initPwa(): void {
  if (initialized || typeof window === 'undefined') return;
  initialized = true;

  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    deferredPrompt = event as BeforeInstallPromptEvent;
    notify();
  });

  window.addEventListener('appinstalled', () => {
    deferredPrompt = null;
    notify();
  });

  if ('serviceWorker' in navigator && window.isSecureContext) {
    void navigator.serviceWorker.register(RING_SW_PATH, { scope: '/' }).catch(() => undefined);
  }
}

export function useInstallPrompt(): {
  canInstall: boolean;
  install: () => Promise<'accepted' | 'dismissed' | 'unavailable'>;
} {
  const [installable, setInstallable] = useState(canInstallApp);

  useEffect(() => {
    return subscribeInstallAvailability(() => {
      setInstallable(canInstallApp());
    });
  }, []);

  return { canInstall: installable, install: promptInstallApp };
}
