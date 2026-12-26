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

/** A colour in each corner of the chat, running into one another. */
function corners(topLeft: string, topRight: string, bottomLeft: string, bottomRight: string): string {
  return [
    `radial-gradient(circle at 100% 0%, ${topRight}, transparent 70%)`,
    `radial-gradient(circle at 0% 100%, ${bottomLeft}, transparent 70%)`,
    `linear-gradient(135deg, ${topLeft} 20%, ${bottomRight} 80%)`,
  ].join(', ');
}

export const WALLPAPER_PRESETS: readonly WallpaperPreset[] = [
  {
    id: 'frost',
    label: 'Frost',
    maskUrl: '/assets/wallpapers/frost.svg',
    maskSize: '640px 640px',
    darkGradient: corners('#2fa3b8', '#7fa6b5', '#4a58c4', '#3f74c8'),
    lightGradient: corners('#0e7f96', '#47707c', '#4148a8', '#2563b0'),
    darkStrokeStart: '#7fa6b5',
    darkStrokeEnd: '#4a58c4',
    lightStrokeStart: '#47707c',
    lightStrokeEnd: '#4148a8',
  },
  {
    id: 'doodles',
    label: 'Playful Doodles',
    maskUrl: '/assets/wallpapers/doodles.svg',
    maskSize: '640px 640px',
    darkGradient: corners('#7f86c8', '#a3abe8', '#a39be8', '#8088cc'),
    lightGradient: corners('#4a56a0', '#5b6fc2', '#6a5bc2', '#4a56a0'),
    darkStrokeStart: '#a3abe8',
    darkStrokeEnd: '#a39be8',
    lightStrokeStart: '#5b6fc2',
    lightStrokeEnd: '#6a5bc2',
  },
  {
    id: 'starfleet',
    label: 'Starfleet',
    maskUrl: '/assets/wallpapers/starfleet.svg',
    maskSize: '640px 640px',
    darkGradient: corners('#6f68c8', '#6f95a8', '#a05cb8', '#5a78c8'),
    lightGradient: corners('#4a4496', '#3f6b80', '#7f3f96', '#3b5596'),
    darkStrokeStart: '#6f95a8',
    darkStrokeEnd: '#a05cb8',
    lightStrokeStart: '#3f6b80',
    lightStrokeEnd: '#7f3f96',
  },
  {
    id: 'calculus',
    label: 'Calculus',
    maskUrl: '/assets/wallpapers/calculus.svg',
    maskSize: '640px 640px',
    darkGradient: corners('#9ea070', '#a0a070', '#4fa574', '#b8b840'),
    lightGradient: corners('#6a6c34', '#73733a', '#1f7d4a', '#80800f'),
    darkStrokeStart: '#a0a070',
    darkStrokeEnd: '#4fa574',
    lightStrokeStart: '#73733a',
    lightStrokeEnd: '#1f7d4a',
  },
  {
    id: 'twilight',
    label: 'Twilight Art',
    maskUrl: '/assets/wallpapers/twilight.svg',
    maskSize: '640px 640px',
    darkGradient: corners('#cc5a98', '#c08060', '#9a45cc', '#5f5ad8'),
    lightGradient: corners('#b03a7c', '#9a5a38', '#7f2fb0', '#4a45c0'),
    darkStrokeStart: '#c08060',
    darkStrokeEnd: '#9a45cc',
    lightStrokeStart: '#9a5a38',
    lightStrokeEnd: '#7f2fb0',
  },
  {
    id: 'alchemy',
    label: 'Alchemy',
    maskUrl: '/assets/wallpapers/alchemy.svg',
    maskSize: '640px 640px',
    darkGradient: corners('#a88a5c', '#b8ae98', '#a88f48', '#b8893a'),
    lightGradient: corners('#7d6034', '#6f664f', '#7d6620', '#8f6414'),
    darkStrokeStart: '#b8ae98',
    darkStrokeEnd: '#a88f48',
    lightStrokeStart: '#6f664f',
    lightStrokeEnd: '#7d6620',
  },
  {
    id: 'arcade',
    label: 'Arcade',
    maskUrl: '/assets/wallpapers/arcade.svg',
    maskSize: '640px 640px',
    darkGradient: corners('#cc48d4', '#4cbc40', '#2cb49c', '#b8c038'),
    lightGradient: corners('#a82cb0', '#2f8a24', '#12806c', '#7a8010'),
    darkStrokeStart: '#4cbc40',
    darkStrokeEnd: '#2cb49c',
    lightStrokeStart: '#2f8a24',
    lightStrokeEnd: '#12806c',
  },
  {
    id: 'astro',
    label: 'Astro Cat',
    maskUrl: '/assets/wallpapers/astro.svg',
    maskSize: '640px 640px',
    darkGradient: corners('#989250', '#b87850', '#b85f8c', '#a88452'),
    lightGradient: corners('#706a28', '#9a5630', '#9a3f6c', '#80602e'),
    darkStrokeStart: '#b87850',
    darkStrokeEnd: '#b85f8c',
    lightStrokeStart: '#9a5630',
    lightStrokeEnd: '#9a3f6c',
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
