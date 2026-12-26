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
  | 'aurora-tide'
  | 'twilight-horizon'
  | 'forest-canopy'
  | 'warm-dusk'
  | 'rose-mist'
  | 'midnight-ink'
  | 'copper-ember'
  | 'arctic-breeze';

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
  darkGradient: string;
  lightGradient: string;
}

export const WALLPAPER_PRESETS: readonly WallpaperPreset[] = [
  {
    id: 'doodle-classic',
    label: 'Classic CircleUp',
    darkGradient: 'none',
    lightGradient: 'none',
  },
  {
    id: 'aurora-tide',
    label: 'Aurora Tide',
    darkGradient: 'radial-gradient(circle at 18% 20%, rgba(20, 184, 166, 0.34), transparent 55%), radial-gradient(circle at 84% 78%, rgba(56, 189, 248, 0.28), transparent 55%), linear-gradient(145deg, #0b1924 0%, #102a36 52%, #0c1f2c 100%)',
    lightGradient: 'radial-gradient(circle at 18% 20%, rgba(45, 212, 191, 0.28), transparent 55%), radial-gradient(circle at 84% 78%, rgba(56, 189, 248, 0.24), transparent 55%), linear-gradient(145deg, #e0f2fe 0%, #ccffbf 52%, #e6f4f1 100%)',
  },
  {
    id: 'twilight-horizon',
    label: 'Twilight Horizon',
    darkGradient: 'radial-gradient(circle at 22% 18%, rgba(129, 140, 248, 0.36), transparent 54%), radial-gradient(circle at 80% 82%, rgba(192, 132, 252, 0.26), transparent 58%), linear-gradient(150deg, #111328 0%, #1f1b3f 54%, #15142b 100%)',
    lightGradient: 'radial-gradient(circle at 22% 18%, rgba(165, 180, 252, 0.38), transparent 54%), radial-gradient(circle at 80% 82%, rgba(216, 180, 254, 0.34), transparent 58%), linear-gradient(150deg, #eef2ff 0%, #f3e8ff 54%, #e8ecf9 100%)',
  },
  {
    id: 'forest-canopy',
    label: 'Forest Canopy',
    darkGradient: 'radial-gradient(circle at 25% 24%, rgba(16, 185, 129, 0.3), transparent 56%), radial-gradient(circle at 75% 75%, rgba(132, 204, 22, 0.2), transparent 55%), linear-gradient(145deg, #0b1913 0%, #132c20 55%, #0d1d16 100%)',
    lightGradient: 'radial-gradient(circle at 25% 24%, rgba(52, 211, 153, 0.28), transparent 56%), radial-gradient(circle at 75% 75%, rgba(163, 230, 53, 0.24), transparent 55%), linear-gradient(145deg, #ecfdf5 0%, #dcfce7 55%, #f0fdf4 100%)',
  },
  {
    id: 'warm-dusk',
    label: 'Warm Dusk',
    darkGradient: 'radial-gradient(circle at 18% 22%, rgba(249, 115, 22, 0.32), transparent 55%), radial-gradient(circle at 82% 76%, rgba(244, 63, 94, 0.28), transparent 56%), linear-gradient(145deg, #1d1216 0%, #2d1921 52%, #1a1218 100%)',
    lightGradient: 'radial-gradient(circle at 18% 22%, rgba(251, 146, 60, 0.28), transparent 55%), radial-gradient(circle at 82% 76%, rgba(251, 113, 133, 0.24), transparent 56%), linear-gradient(145deg, #fff7ed 0%, #ffe4e6 52%, #fef2f2 100%)',
  },
  {
    id: 'rose-mist',
    label: 'Rose Mist',
    darkGradient: 'radial-gradient(circle at 78% 22%, rgba(236, 72, 153, 0.3), transparent 52%), radial-gradient(circle at 24% 80%, rgba(168, 85, 247, 0.26), transparent 55%), linear-gradient(140deg, #1a111f 0%, #2c162d 55%, #191020 100%)',
    lightGradient: 'radial-gradient(circle at 78% 22%, rgba(244, 114, 182, 0.28), transparent 52%), radial-gradient(circle at 24% 80%, rgba(192, 132, 252, 0.24), transparent 55%), linear-gradient(140deg, #fdf2f8 0%, #fae8ff 55%, #f5f3ff 100%)',
  },
  {
    id: 'midnight-ink',
    label: 'Midnight Ink',
    darkGradient: 'radial-gradient(circle at 30% 20%, rgba(59, 130, 246, 0.22), transparent 52%), radial-gradient(circle at 76% 78%, rgba(100, 116, 139, 0.22), transparent 56%), linear-gradient(150deg, #090d14 0%, #111827 52%, #0a0f18 100%)',
    lightGradient: 'radial-gradient(circle at 30% 20%, rgba(147, 197, 253, 0.3), transparent 52%), radial-gradient(circle at 76% 78%, rgba(203, 213, 225, 0.36), transparent 56%), linear-gradient(150deg, #f1f5f9 0%, #e2e8f0 52%, #eef2f6 100%)',
  },
  {
    id: 'copper-ember',
    label: 'Copper Ember',
    darkGradient: 'radial-gradient(circle at 20% 25%, rgba(234, 179, 8, 0.26), transparent 54%), radial-gradient(circle at 80% 76%, rgba(217, 119, 6, 0.24), transparent 54%), linear-gradient(145deg, #1b150d 0%, #2b1f10 54%, #18130c 100%)',
    lightGradient: 'radial-gradient(circle at 20% 25%, rgba(250, 204, 21, 0.26), transparent 54%), radial-gradient(circle at 80% 76%, rgba(251, 191, 36, 0.24), transparent 54%), linear-gradient(145deg, #fefce8 0%, #fef3c7 54%, #fffbeb 100%)',
  },
  {
    id: 'arctic-breeze',
    label: 'Arctic Breeze',
    darkGradient: 'radial-gradient(circle at 24% 20%, rgba(34, 211, 238, 0.28), transparent 52%), radial-gradient(circle at 78% 78%, rgba(96, 165, 250, 0.26), transparent 55%), linear-gradient(145deg, #0b1822 0%, #102536 52%, #0d1d2a 100%)',
    lightGradient: 'radial-gradient(circle at 24% 20%, rgba(103, 232, 249, 0.3), transparent 52%), radial-gradient(circle at 78% 78%, rgba(147, 197, 253, 0.3), transparent 55%), linear-gradient(145deg, #ecfeff 0%, #e0f2fe 52%, #eff6ff 100%)',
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
