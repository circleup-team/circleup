import { useSyncExternalStore } from 'react';
import {
  getAccentTheme,
  getChatWallpaper,
  getInterfaceScale,
  getMessageCornerRadius,
  getMessageFontSize,
  getNameColor,
  getReducedMotion,
  getThemeMode,
  isDarkTheme,
  subscribeTheme,
  type AccentTheme,
  type InterfaceScale,
  type NameColorId,
  type ThemeMode,
  type WallpaperPreference,
} from './theme.ts';

export {
  ACCENT_PRESETS,
  DEFAULT_WALLPAPER,
  INTERFACE_SCALE_LABELS,
  MSG_FONT_SIZE_DEFAULT,
  MSG_FONT_SIZE_MAX,
  MSG_FONT_SIZE_MIN,
  MSG_RADIUS_DEFAULT,
  MSG_RADIUS_MAX,
  MSG_RADIUS_MIN,
  NAME_COLOR_PRESETS,
  WALLPAPER_PRESETS,
} from './appearancePresets.ts';
export {
  getChatWallpaper,
  getInterfaceScale,
  getMessageCornerRadius,
  getMessageFontSize,
  getNameColor,
  initTheme,
  resetChatWallpaper,
  resolveAccent,
  resolveTheme,
  resolveWallpaperBackground,
  setAccentTheme,
  setChatWallpaper,
  setInterfaceScale,
  setMessageCornerRadius,
  setMessageFontSize,
  setNameColor,
  setReducedMotion,
  setThemeMode,
} from './theme.ts';
export type {
  AccentPreset,
  AccentTheme,
  InterfaceScale,
  NameColorId,
  NameColorPreset,
  NameColorTab,
  ThemeMode,
  WallpaperId,
  WallpaperPreference,
  WallpaperPreset,
} from './theme.ts';

export function useTheme(): {
  mode: ThemeMode;
  dark: boolean;
  accent: AccentTheme;
  reducedMotion: boolean;
  msgRadius: number;
  msgFontSize: number;
  interfaceScale: InterfaceScale;
  wallpaper: WallpaperPreference;
  nameColor: NameColorId;
} {
  const mode = useSyncExternalStore(subscribeTheme, getThemeMode, () => 'system' as const);
  const dark = useSyncExternalStore(subscribeTheme, isDarkTheme, () => true);
  const accent = useSyncExternalStore(subscribeTheme, getAccentTheme, () => 'ocean' as const);
  const reducedMotion = useSyncExternalStore(subscribeTheme, getReducedMotion, () => false);
  const msgRadius = useSyncExternalStore(subscribeTheme, getMessageCornerRadius, () => 14);
  const msgFontSize = useSyncExternalStore(subscribeTheme, getMessageFontSize, () => 15);
  const interfaceScale = useSyncExternalStore(subscribeTheme, getInterfaceScale, () => 'default' as const);
  const wallpaper = useSyncExternalStore(subscribeTheme, getChatWallpaper, () => ({
    id: 'doodle-classic' as const,
    pattern: true,
    color: true,
    blurred: false,
  }));
  const nameColor = useSyncExternalStore(subscribeTheme, getNameColor, () => 'default' as const);
  return { mode, dark, accent, reducedMotion, msgRadius, msgFontSize, interfaceScale, wallpaper, nameColor };
}
