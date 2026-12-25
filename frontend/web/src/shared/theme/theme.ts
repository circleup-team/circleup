export type ThemeMode = 'system' | 'dark' | 'light';
export type AccentTheme = 'ocean' | 'violet' | 'emerald' | 'coral';

const STORAGE_KEY = 'circleup.theme';
const ACCENT_STORAGE_KEY = 'circleup.accent';
const REDUCED_MOTION_STORAGE_KEY = 'circleup.reducedMotion';

function prefersDark(): MediaQueryList | null {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return null;
  }
  return window.matchMedia('(prefers-color-scheme: dark)');
}

function readMode(): ThemeMode {
  try {
    const stored = typeof localStorage !== 'undefined' ? localStorage.getItem(STORAGE_KEY) : null;
    return stored === 'dark' || stored === 'light' ? stored : 'system';
  } catch {
    return 'system';
  }
}

export function resolveAccent(value: string | null | undefined): AccentTheme {
  return value === 'violet' || value === 'emerald' || value === 'coral' ? value : 'ocean';
}

function readAccent(): AccentTheme {
  try {
    return resolveAccent(typeof localStorage !== 'undefined' ? localStorage.getItem(ACCENT_STORAGE_KEY) : null);
  } catch {
    return 'ocean';
  }
}

function readReducedMotion(): boolean {
  try {
    return typeof localStorage !== 'undefined' && localStorage.getItem(REDUCED_MOTION_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

let mode: ThemeMode = 'system';
let accent: AccentTheme = 'ocean';
let reducedMotion = false;
const listeners = new Set<() => void>();

export function resolveTheme(value: ThemeMode, systemIsDark: boolean): 'dark' | 'light' {
  return value === 'system' ? (systemIsDark ? 'dark' : 'light') : value;
}

function apply() {
  if (typeof document !== 'undefined') {
    const media = prefersDark();
    document.documentElement.dataset.theme = resolveTheme(mode, media ? media.matches : true);
    document.documentElement.dataset.accent = accent;
    if (reducedMotion) {
      document.documentElement.dataset.reducedMotion = 'true';
    } else {
      delete document.documentElement.dataset.reducedMotion;
    }
  }
  listeners.forEach((listener) => listener());
}

/** Call once before the first render, so the page never flashes the wrong theme. */
export function initTheme() {
  mode = readMode();
  accent = readAccent();
  reducedMotion = readReducedMotion();
  prefersDark()?.addEventListener('change', apply);
  apply();
}

export function setThemeMode(next: ThemeMode) {
  mode = next;
  try {
    localStorage.setItem(STORAGE_KEY, next);
  } catch {
    // Private browsing: the choice lasts until the page is closed.
  }
  apply();
}

export function setAccentTheme(next: AccentTheme) {
  accent = resolveAccent(next);
  try {
    localStorage.setItem(ACCENT_STORAGE_KEY, accent);
  } catch {
    // Private browsing: the choice lasts until the page is closed.
  }
  apply();
}

export function setReducedMotion(next: boolean) {
  reducedMotion = Boolean(next);
  try {
    localStorage.setItem(REDUCED_MOTION_STORAGE_KEY, reducedMotion ? 'true' : 'false');
  } catch {
    // Private browsing: the choice lasts until the page is closed.
  }
  apply();
}

export function getThemeMode(): ThemeMode {
  return mode;
}

export function getAccentTheme(): AccentTheme {
  return accent;
}

export function getReducedMotion(): boolean {
  return reducedMotion;
}

export function isDarkTheme(): boolean {
  return typeof document !== 'undefined' && document.documentElement.dataset.theme === 'dark';
}

export function subscribeTheme(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
