export type ThemeMode = 'system' | 'dark' | 'light';

const STORAGE_KEY = 'circleup.theme';

function prefersDark(): MediaQueryList {
  return window.matchMedia('(prefers-color-scheme: dark)');
}

function readMode(): ThemeMode {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    return stored === 'dark' || stored === 'light' ? stored : 'system';
  } catch {
    return 'system';
  }
}

let mode: ThemeMode = 'system';
const listeners = new Set<() => void>();

export function resolveTheme(value: ThemeMode, systemIsDark: boolean): 'dark' | 'light' {
  return value === 'system' ? (systemIsDark ? 'dark' : 'light') : value;
}

function apply() {
  document.documentElement.dataset.theme = resolveTheme(mode, prefersDark().matches);
  listeners.forEach((listener) => listener());
}

/** Call once before the first render, so the page never flashes the wrong theme. */
export function initTheme() {
  mode = readMode();
  prefersDark().addEventListener('change', apply);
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

export function getThemeMode(): ThemeMode {
  return mode;
}

export function isDarkTheme(): boolean {
  return document.documentElement.dataset.theme === 'dark';
}

export function subscribeTheme(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
