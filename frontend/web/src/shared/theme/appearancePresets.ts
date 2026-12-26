export type ThemeMode = 'system' | 'dark' | 'light';

export type AccentTheme =
  | 'ocean'
  | 'violet'
  | 'emerald'
  | 'coral'
  | 'sunset'
  | 'amber'
  | 'rose'
  | 'slate';

export type InterfaceScale = 'compact' | 'default' | 'comfortable';

export type WallpaperId =
  | 'doodle-classic'
  | 'frost'
  | 'doodles'
  | 'starfleet'
  | 'calculus'
  | 'twilight'
  | 'alchemy'
  | 'arcade'
  | 'astro';

export interface WallpaperPreference {
  id: WallpaperId;
  pattern: boolean;
  color: boolean;
  blurred: boolean;
}

export type NameColorId =
  | 'default'
  | 'ocean'
  | 'violet'
  | 'emerald'
  | 'coral'
  | 'amber'
  | 'rose'
  | 'cyan';

export type NameColorTab = 'profile' | 'name';

export const MSG_RADIUS_MIN = 6;
export const MSG_RADIUS_MAX = 20;
export const MSG_RADIUS_DEFAULT = 14;

export const MSG_FONT_SIZE_MIN = 12;
export const MSG_FONT_SIZE_MAX = 18;
export const MSG_FONT_SIZE_DEFAULT = 15;

export const DEFAULT_WALLPAPER: WallpaperPreference = {
  id: 'doodle-classic',
  pattern: true,
  color: true,
  blurred: false,
};

export interface AccentPreset {
  id: AccentTheme;
  label: string;
  emoji: string;
  bg: string;
  inBubble: string;
  outBubble: string;
  bubbleGradient: string;
  dot: string;
}

export const ACCENT_PRESETS: readonly AccentPreset[] = [
  {
    id: 'ocean',
    label: 'Ocean Blue',
    emoji: '🏠',
    bg: '#101824',
    inBubble: '#1f2937',
    outBubble: '#2b5278',
    bubbleGradient: 'linear-gradient(135deg, #2b85f0 0%, #56a8ff 100%)',
    dot: '#2b85f0',
  },
  {
    id: 'amber',
    label: 'Golden Amber',
    emoji: '🐥',
    bg: '#1c170f',
    inBubble: '#2c2418',
    outBubble: '#694e1b',
    bubbleGradient: 'linear-gradient(135deg, #d97706 0%, #fbbf24 100%)',
    dot: '#eab308',
  },
  {
    id: 'slate',
    label: 'Cool Slate',
    emoji: '⛄',
    bg: '#131820',
    inBubble: '#222a36',
    outBubble: '#3b4b5e',
    bubbleGradient: 'linear-gradient(135deg, #475569 0%, #94a3b8 100%)',
    dot: '#64748b',
  },
  {
    id: 'emerald',
    label: 'Emerald Night',
    emoji: '💎',
    bg: '#0f1b18',
    inBubble: '#192d27',
    outBubble: '#1b5c49',
    bubbleGradient: 'linear-gradient(135deg, #059669 0%, #2dd4bf 100%)',
    dot: '#10b981',
  },
  {
    id: 'sunset',
    label: 'Sunset Glow',
    emoji: '👩‍🏫',
    bg: '#1f1419',
    inBubble: '#302028',
    outBubble: '#7c3a4c',
    bubbleGradient: 'linear-gradient(135deg, #ea580c 0%, #fb7185 100%)',
    dot: '#f97316',
  },
  {
    id: 'rose',
    label: 'Wild Rose',
    emoji: '🌷',
    bg: '#1e131e',
    inBubble: '#2e1d2e',
    outBubble: '#6b2c59',
    bubbleGradient: 'linear-gradient(135deg, #db2777 0%, #f472b6 100%)',
    dot: '#ec4899',
  },
  {
    id: 'violet',
    label: 'Violet Dusk',
    emoji: '💜',
    bg: '#151225',
    inBubble: '#231f3b',
    outBubble: '#4a3b7a',
    bubbleGradient: 'linear-gradient(135deg, #6d28d9 0%, #a78bfa 100%)',
    dot: '#7c5cff',
  },
  {
    id: 'coral',
    label: 'Sunset Coral',
    emoji: '🌇',
    bg: '#1d1316',
    inBubble: '#2e1d22',
    outBubble: '#6e353f',
    bubbleGradient: 'linear-gradient(135deg, #e04f33 0%, #fb923c 100%)',
    dot: '#f06548',
  },
];

export interface WallpaperPreset {
  id: WallpaperId;
  label: string;
  maskUrl: string;
  maskSize: string;
  darkGradient: string;
  lightGradient: string;
  darkStrokeStart: string;
  darkStrokeEnd: string;
  lightStrokeStart: string;
  lightStrokeEnd: string;
}

export const WALLPAPER_PRESETS: readonly WallpaperPreset[] = [
  {
    id: 'frost',
    label: 'Frost',
    maskUrl: '/assets/wallpapers/frost.svg',
    maskSize: '360px 360px',
    darkGradient: 'linear-gradient(135deg, #22d3ee 0%, #38bdf8 45%, #3b82f6 100%)',
    lightGradient: 'linear-gradient(135deg, #0284c7 0%, #2563eb 100%)',
    darkStrokeStart: '#22d3ee',
    darkStrokeEnd: '#3b82f6',
    lightStrokeStart: '#0284c7',
    lightStrokeEnd: '#2563eb',
  },
  {
    id: 'doodles',
    label: 'Playful Doodles',
    maskUrl: '/assets/wallpapers/doodles.svg',
    maskSize: '360px 360px',
    darkGradient: 'linear-gradient(135deg, #7c8fd6 0%, #9ab0e8 55%, #667bc4 100%)',
    lightGradient: 'linear-gradient(135deg, #4355a4 0%, #5b6fc2 100%)',
    darkStrokeStart: '#7c8fd6',
    darkStrokeEnd: '#667bc4',
    lightStrokeStart: '#4355a4',
    lightStrokeEnd: '#5b6fc2',
  },
  {
    id: 'starfleet',
    label: 'Starfleet',
    maskUrl: '/assets/wallpapers/starfleet.svg',
    maskSize: '360px 360px',
    darkGradient: 'linear-gradient(135deg, #4b6cb7 0%, #6859b8 52%, #7f57a8 100%)',
    lightGradient: 'linear-gradient(135deg, #3b4f91 0%, #5c3e91 100%)',
    darkStrokeStart: '#4b6cb7',
    darkStrokeEnd: '#7f57a8',
    lightStrokeStart: '#3b4f91',
    lightStrokeEnd: '#5c3e91',
  },
  {
    id: 'calculus',
    label: 'Calculus',
    maskUrl: '/assets/wallpapers/calculus.svg',
    maskSize: '360px 360px',
    darkGradient: 'linear-gradient(135deg, #22c55e 0%, #a3e635 45%, #eab308 82%, #14b8a6 100%)',
    lightGradient: 'linear-gradient(135deg, #15803d 0%, #65a30d 55%, #0f766e 100%)',
    darkStrokeStart: '#22c55e',
    darkStrokeEnd: '#eab308',
    lightStrokeStart: '#15803d',
    lightStrokeEnd: '#0f766e',
  },
  {
    id: 'twilight',
    label: 'Twilight Art',
    maskUrl: '/assets/wallpapers/twilight.svg',
    maskSize: '360px 360px',
    darkGradient: 'linear-gradient(135deg, #f472b6 0%, #d946ef 45%, #6366f1 100%)',
    lightGradient: 'linear-gradient(135deg, #db2777 0%, #9333ea 55%, #4f46e5 100%)',
    darkStrokeStart: '#f472b6',
    darkStrokeEnd: '#6366f1',
    lightStrokeStart: '#db2777',
    lightStrokeEnd: '#4f46e5',
  },
  {
    id: 'alchemy',
    label: 'Alchemy',
    maskUrl: '/assets/wallpapers/alchemy.svg',
    maskSize: '360px 360px',
    darkGradient: 'linear-gradient(135deg, #d99b52 0%, #b5844b 52%, #7e7788 100%)',
    lightGradient: 'linear-gradient(135deg, #9a6523 0%, #78552b 55%, #524d5c 100%)',
    darkStrokeStart: '#d99b52',
    darkStrokeEnd: '#7e7788',
    lightStrokeStart: '#9a6523',
    lightStrokeEnd: '#524d5c',
  },
  {
    id: 'arcade',
    label: 'Arcade',
    maskUrl: '/assets/wallpapers/arcade.svg',
    maskSize: '360px 360px',
    darkGradient: 'linear-gradient(135deg, #ec4899 0%, #8b5cf6 34%, #06b6d4 66%, #84cc16 100%)',
    lightGradient: 'linear-gradient(135deg, #db2777 0%, #6d28d9 36%, #0284c7 68%, #4d7c0f 100%)',
    darkStrokeStart: '#ec4899',
    darkStrokeEnd: '#84cc16',
    lightStrokeStart: '#db2777',
    lightStrokeEnd: '#4d7c0f',
  },
  {
    id: 'astro',
    label: 'Astro Cat',
    maskUrl: '/assets/wallpapers/astro.svg',
    maskSize: '360px 360px',
    darkGradient: 'linear-gradient(135deg, #c2855c 0%, #9b6b68 55%, #636e82 100%)',
    lightGradient: 'linear-gradient(135deg, #9a5b32 0%, #744947 55%, #475569 100%)',
    darkStrokeStart: '#c2855c',
    darkStrokeEnd: '#636e82',
    lightStrokeStart: '#9a5b32',
    lightStrokeEnd: '#475569',
  },
];

export interface NameColorPreset {
  id: NameColorId;
  label: string;
  color: string;
  bannerDark: string;
  bannerLight: string;
}

export const NAME_COLOR_PRESETS: readonly NameColorPreset[] = [
  {
    id: 'ocean',
    label: 'Sky',
    color: '#38bdf8',
    bannerDark: 'linear-gradient(135deg, #10375c 0%, #1d4ed8 100%)',
    bannerLight: 'linear-gradient(135deg, #bae6fd 0%, #60a5fa 100%)',
  },
  {
    id: 'violet',
    label: 'Plum',
    color: '#a78bfa',
    bannerDark: 'linear-gradient(135deg, #312e81 0%, #6d28d9 100%)',
    bannerLight: 'linear-gradient(135deg, #ddd6fe 0%, #a78bfa 100%)',
  },
  {
    id: 'emerald',
    label: 'Mint',
    color: '#34d399',
    bannerDark: 'linear-gradient(135deg, #064e3b 0%, #059669 100%)',
    bannerLight: 'linear-gradient(135deg, #a7f3d0 0%, #34d399 100%)',
  },
  {
    id: 'coral',
    label: 'Coral',
    color: '#fb7185',
    bannerDark: 'linear-gradient(135deg, #881337 0%, #e11d48 100%)',
    bannerLight: 'linear-gradient(135deg, #fecdd3 0%, #fb7185 100%)',
  },
  {
    id: 'amber',
    label: 'Amber',
    color: '#fbbf24',
    bannerDark: 'linear-gradient(135deg, #78350f 0%, #d97706 100%)',
    bannerLight: 'linear-gradient(135deg, #fde68a 0%, #f59e0b 100%)',
  },
  {
    id: 'rose',
    label: 'Berry',
    color: '#f472b6',
    bannerDark: 'linear-gradient(135deg, #701a75 0%, #db2777 100%)',
    bannerLight: 'linear-gradient(135deg, #fbcfe8 0%, #ec4899 100%)',
  },
  {
    id: 'cyan',
    label: 'Lagoon',
    color: '#22d3ee',
    bannerDark: 'linear-gradient(135deg, #164e63 0%, #0891b2 100%)',
    bannerLight: 'linear-gradient(135deg, #a5f3fc 0%, #22d3ee 100%)',
  },
];

export const INTERFACE_SCALE_LABELS: readonly { id: InterfaceScale; label: string; factor: string }[] = [
  { id: 'compact', label: 'Compact', factor: '0.93' },
  { id: 'default', label: 'Default', factor: '1' },
  { id: 'comfortable', label: 'Comfortable', factor: '1.06' },
];
