import { useSyncExternalStore } from 'react';
import { getThemeMode, isDarkTheme, subscribeTheme, type ThemeMode } from './theme.ts';

export { initTheme, resolveTheme, setThemeMode } from './theme.ts';
export type { ThemeMode } from './theme.ts';

export function useTheme(): { mode: ThemeMode; dark: boolean } {
  const mode = useSyncExternalStore(subscribeTheme, getThemeMode, () => 'system' as const);
  const dark = useSyncExternalStore(subscribeTheme, isDarkTheme, () => true);
  return { mode, dark };
}
