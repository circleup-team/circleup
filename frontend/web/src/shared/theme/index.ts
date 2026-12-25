import { useSyncExternalStore } from 'react';
import {
  getAccentTheme,
  getReducedMotion,
  getThemeMode,
  isDarkTheme,
  subscribeTheme,
  type AccentTheme,
  type ThemeMode,
} from './theme.ts';

export {
  initTheme,
  resolveAccent,
  resolveTheme,
  setAccentTheme,
  setReducedMotion,
  setThemeMode,
} from './theme.ts';
export type { AccentTheme, ThemeMode } from './theme.ts';

export function useTheme(): {
  mode: ThemeMode;
  dark: boolean;
  accent: AccentTheme;
  reducedMotion: boolean;
} {
  const mode = useSyncExternalStore(subscribeTheme, getThemeMode, () => 'system' as const);
  const dark = useSyncExternalStore(subscribeTheme, isDarkTheme, () => true);
  const accent = useSyncExternalStore(subscribeTheme, getAccentTheme, () => 'ocean' as const);
  const reducedMotion = useSyncExternalStore(subscribeTheme, getReducedMotion, () => false);
  return { mode, dark, accent, reducedMotion };
}
