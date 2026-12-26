import {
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
  type AccentTheme,
  type InterfaceScale,
  type NameColorId,
  type ThemeMode,
  type WallpaperId,
  type WallpaperPreference,
} from './appearancePresets.ts';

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
} from './appearancePresets.ts';

const STORAGE_KEY = 'circleup.theme';
const ACCENT_STORAGE_KEY = 'circleup.accent';
const REDUCED_MOTION_STORAGE_KEY = 'circleup.reducedMotion';
const MSG_RADIUS_STORAGE_KEY = 'circleup.msgRadius';
const MSG_FONT_SIZE_STORAGE_KEY = 'circleup.msgFontSize';
const INTERFACE_SCALE_STORAGE_KEY = 'circleup.interfaceScale';
const WALLPAPER_STORAGE_KEY = 'circleup.wallpaper';
const NAME_COLOR_STORAGE_KEY = 'circleup.nameColor';

const VALID_ACCENTS = new Set<string>(ACCENT_PRESETS.map((item) => item.id));
const VALID_WALLPAPERS = new Set<string>(WALLPAPER_PRESETS.map((item) => item.id));
const VALID_NAME_COLORS = new Set<string>(['default', ...NAME_COLOR_PRESETS.map((item) => item.id)]);

function prefersDark(): MediaQueryList | null {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return null;
  }
  return window.matchMedia('(prefers-color-scheme: dark)');
}

function safeGet(key: string): string | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage.getItem(key) : null;
  } catch {
    return null;
  }
}

function safeSet(key: string, value: string): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(key, value);
    }
  } catch {
    // Private browsing: the choice lasts until the page is closed.
  }
}

function clampInt(raw: number | string | null | undefined, min: number, max: number, fallback: number): number {
  // Number(null) is 0, which would count as the smallest choice.
  if (raw === null || raw === undefined || raw === '') return fallback;
  const num = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, Math.round(num)));
}

export function resolveAccent(value: string | null | undefined): AccentTheme {
  return value && VALID_ACCENTS.has(value) ? (value as AccentTheme) : 'ocean';
}

export function resolveInterfaceScale(value: string | null | undefined): InterfaceScale {
  return value === 'compact' || value === 'comfortable' ? value : 'default';
}

export function resolveWallpaperId(value: string | null | undefined): WallpaperId {
  return value && VALID_WALLPAPERS.has(value) ? (value as WallpaperId) : 'doodle-classic';
}

export function resolveNameColor(value: string | null | undefined): NameColorId {
  return value && VALID_NAME_COLORS.has(value) ? (value as NameColorId) : 'default';
}

function readMode(): ThemeMode {
  const stored = safeGet(STORAGE_KEY);
  return stored === 'dark' || stored === 'light' ? stored : 'system';
}

function readAccent(): AccentTheme {
  return resolveAccent(safeGet(ACCENT_STORAGE_KEY));
}

function readReducedMotion(): boolean {
  return safeGet(REDUCED_MOTION_STORAGE_KEY) === 'true';
}

function readMsgRadius(): number {
  return clampInt(safeGet(MSG_RADIUS_STORAGE_KEY), MSG_RADIUS_MIN, MSG_RADIUS_MAX, MSG_RADIUS_DEFAULT);
}

function readMsgFontSize(): number {
  return clampInt(
    safeGet(MSG_FONT_SIZE_STORAGE_KEY),
    MSG_FONT_SIZE_MIN,
    MSG_FONT_SIZE_MAX,
    MSG_FONT_SIZE_DEFAULT,
  );
}

function readInterfaceScale(): InterfaceScale {
  return resolveInterfaceScale(safeGet(INTERFACE_SCALE_STORAGE_KEY));
}

function readWallpaper(): WallpaperPreference {
  const raw = safeGet(WALLPAPER_STORAGE_KEY);
  if (!raw) return { ...DEFAULT_WALLPAPER };
  try {
    const parsed = JSON.parse(raw) as Partial<WallpaperPreference> | null;
    if (!parsed || typeof parsed !== 'object') return { ...DEFAULT_WALLPAPER };
    return {
      id: resolveWallpaperId(parsed.id),
      pattern: parsed.pattern !== false,
      color: parsed.color !== false,
      blurred: Boolean(parsed.blurred),
    };
  } catch {
    return { ...DEFAULT_WALLPAPER };
  }
}

function readNameColor(): NameColorId {
  return resolveNameColor(safeGet(NAME_COLOR_STORAGE_KEY));
}

let mode: ThemeMode = 'system';
let accent: AccentTheme = 'ocean';
let reducedMotion = false;
let msgRadius = MSG_RADIUS_DEFAULT;
let msgFontSize = MSG_FONT_SIZE_DEFAULT;
let interfaceScale: InterfaceScale = 'default';
let wallpaper: WallpaperPreference = { ...DEFAULT_WALLPAPER };
let nameColor: NameColorId = 'default';
const listeners = new Set<() => void>();

export function resolveTheme(value: ThemeMode, systemIsDark: boolean): 'dark' | 'light' {
  return value === 'system' ? (systemIsDark ? 'dark' : 'light') : value;
}

export interface ResolvedWallpaperPattern {
  baseColor: string;
  maskUrl: string;
  maskSize: string;
  strokeStart: string;
  strokeEnd: string;
  strokeGradient: string;
  opacity: number;
  blurPx: number;
}

export function resolveWallpaperPattern(
  pref: WallpaperPreference,
  dark: boolean,
): ResolvedWallpaperPattern {
  const baseColor = dark ? '#000000' : '#f2f4f7';
  const preset = WALLPAPER_PRESETS.find((item) => item.id === pref.id);
  if (!preset) {
    // The default wallpaper is drawn by theme.css and takes the colours of the accent.
    const start = pref.color ? 'var(--chat-doodle-tint)' : dark ? '#94a3b8' : '#64748b';
    const end = pref.color ? 'var(--chat-doodle-tint-end)' : dark ? '#64748b' : '#94a3b8';
    return {
      baseColor: 'var(--chat-bg)',
      maskUrl: '/assets/chat-doodle-pattern.svg',
      maskSize: '640px 640px',
      strokeStart: start,
      strokeEnd: end,
      strokeGradient: `linear-gradient(40deg, ${end}, color-mix(in srgb, ${end} var(--chat-doodle-middle), transparent) 50%, ${start})`,
      opacity: pref.pattern ? (dark ? 0.52 : 0.24) : 0,
      blurPx: pref.blurred && pref.pattern ? 3 : 0,
    };
  }
  const strokeStart = pref.color
    ? dark
      ? preset.darkStrokeStart
      : preset.lightStrokeStart
    : dark
      ? '#94a3b8'
      : '#64748b';
  const strokeEnd = pref.color
    ? dark
      ? preset.darkStrokeEnd
      : preset.lightStrokeEnd
    : dark
      ? '#64748b'
      : '#94a3b8';

  return {
    baseColor,
    maskUrl: preset.maskUrl,
    maskSize: preset.maskSize,
    strokeStart,
    strokeEnd,
    strokeGradient: pref.color
      ? dark
        ? preset.darkGradient
        : preset.lightGradient
      : `linear-gradient(135deg, ${strokeStart}, ${strokeEnd})`,
    opacity: pref.pattern ? (dark ? 0.52 : 0.24) : 0,
    blurPx: pref.blurred && pref.pattern ? 3 : 0,
  };
}

function apply() {
  if (typeof document !== 'undefined') {
    const root = document.documentElement;
    const media = prefersDark();
    const resolvedTheme = resolveTheme(mode, media ? media.matches : true);
    const dark = resolvedTheme === 'dark';

    root.dataset.theme = resolvedTheme;
    root.dataset.accent = accent;
    // --panel of theme.css: the top bar, which a phone's address bar continues.
    document
      .querySelector?.('meta[name="theme-color"]')
      ?.setAttribute('content', dark ? '#17212b' : '#ffffff');
    root.dataset.scale = interfaceScale;
    if (reducedMotion) {
      root.dataset.reducedMotion = 'true';
    } else {
      delete root.dataset.reducedMotion;
    }

    if (root.style && typeof root.style.setProperty === 'function') {
      const accentPreset = ACCENT_PRESETS.find((item) => item.id === accent);
      root.style.setProperty('--accent-primary', accentPreset?.dot ?? '#2b85f0');
      root.style.setProperty('--msg-radius', `${msgRadius}px`);
      root.style.setProperty('--msg-tail-radius', `${Math.max(3, Math.round(msgRadius / 3.5))}px`);
      root.style.setProperty('--msg-font-size', `${msgFontSize}px`);

      const scaleEntry = INTERFACE_SCALE_LABELS.find((item) => item.id === interfaceScale);
      root.style.setProperty('--ui-scale', scaleEntry?.factor ?? '1');

      root.style.removeProperty('--chat-wallpaper');
      const resolved = resolveWallpaperPattern(wallpaper, dark);
      if (wallpaper.id === 'doodle-classic' && wallpaper.color) {
        root.style.removeProperty('--chat-wallpaper-mask');
        root.style.removeProperty('--chat-wallpaper-size');
        root.style.removeProperty('--chat-doodle-gradient');
        root.style.removeProperty('--chat-doodle-tint');
        root.style.removeProperty('--chat-doodle-tint-end');
      } else {
        root.style.setProperty('--chat-wallpaper-mask', `url('${resolved.maskUrl}')`);
        root.style.setProperty('--chat-wallpaper-size', resolved.maskSize);
        root.style.setProperty('--chat-doodle-gradient', resolved.strokeGradient);
        root.style.setProperty('--chat-doodle-tint', resolved.strokeStart);
        root.style.setProperty('--chat-doodle-tint-end', resolved.strokeEnd);
      }

      // The other wallpapers are made for their own plain background.
      if (wallpaper.id === 'doodle-classic') {
        root.style.removeProperty('--chat-bg');
      } else {
        root.style.setProperty('--chat-bg', resolved.baseColor);
      }

      root.style.setProperty('--chat-wallpaper-blur', `${resolved.blurPx}px`);
      if (!wallpaper.pattern) {
        root.style.setProperty('--chat-doodle-opacity', '0');
      } else if (wallpaper.id !== 'doodle-classic') {
        root.style.setProperty('--chat-doodle-opacity', String(resolved.opacity));
      } else {
        root.style.removeProperty('--chat-doodle-opacity');
      }

      const namePreset = NAME_COLOR_PRESETS.find((item) => item.id === nameColor);
      if (namePreset) {
        root.style.setProperty('--profile-accent-color', namePreset.color);
        root.style.setProperty(
          '--profile-banner-gradient',
          dark ? namePreset.bannerDark : namePreset.bannerLight,
        );
      } else {
        root.style.removeProperty('--profile-accent-color');
        root.style.removeProperty('--profile-banner-gradient');
      }
    }
  }
  listeners.forEach((listener) => listener());
}

/** Call once before the first render, so the page never flashes the wrong theme. */
export function initTheme() {
  mode = readMode();
  accent = readAccent();
  reducedMotion = readReducedMotion();
  msgRadius = readMsgRadius();
  msgFontSize = readMsgFontSize();
  interfaceScale = readInterfaceScale();
  wallpaper = readWallpaper();
  nameColor = readNameColor();
  prefersDark()?.addEventListener('change', apply);
  apply();
}

export function setThemeMode(next: ThemeMode) {
  mode = next;
  safeSet(STORAGE_KEY, next);
  apply();
}

export function setAccentTheme(next: AccentTheme) {
  accent = resolveAccent(next);
  safeSet(STORAGE_KEY, mode);
  safeSet(ACCENT_STORAGE_KEY, accent);
  apply();
}

export function setReducedMotion(next: boolean) {
  reducedMotion = Boolean(next);
  safeSet(REDUCED_MOTION_STORAGE_KEY, reducedMotion ? 'true' : 'false');
  apply();
}

export function setMessageCornerRadius(next: number) {
  msgRadius = clampInt(next, MSG_RADIUS_MIN, MSG_RADIUS_MAX, MSG_RADIUS_DEFAULT);
  safeSet(MSG_RADIUS_STORAGE_KEY, String(msgRadius));
  apply();
}

export function setMessageFontSize(next: number) {
  msgFontSize = clampInt(next, MSG_FONT_SIZE_MIN, MSG_FONT_SIZE_MAX, MSG_FONT_SIZE_DEFAULT);
  safeSet(MSG_FONT_SIZE_STORAGE_KEY, String(msgFontSize));
  apply();
}

export function setInterfaceScale(next: InterfaceScale) {
  interfaceScale = resolveInterfaceScale(next);
  safeSet(INTERFACE_SCALE_STORAGE_KEY, interfaceScale);
  apply();
}

export function setChatWallpaper(next: WallpaperPreference) {
  wallpaper = {
    id: resolveWallpaperId(next.id),
    pattern: Boolean(next.pattern),
    color: Boolean(next.color),
    blurred: Boolean(next.blurred),
  };
  safeSet(WALLPAPER_STORAGE_KEY, JSON.stringify(wallpaper));
  apply();
}

export function resetChatWallpaper() {
  setChatWallpaper(DEFAULT_WALLPAPER);
}

export function setNameColor(next: NameColorId) {
  nameColor = resolveNameColor(next);
  safeSet(NAME_COLOR_STORAGE_KEY, nameColor);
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

export function getMessageCornerRadius(): number {
  return msgRadius;
}

export function getMessageFontSize(): number {
  return msgFontSize;
}

export function getInterfaceScale(): InterfaceScale {
  return interfaceScale;
}

export function getChatWallpaper(): WallpaperPreference {
  return wallpaper;
}

export function getNameColor(): NameColorId {
  return nameColor;
}

export function isDarkTheme(): boolean {
  return typeof document !== 'undefined' && document.documentElement.dataset.theme === 'dark';
}

export function subscribeTheme(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
