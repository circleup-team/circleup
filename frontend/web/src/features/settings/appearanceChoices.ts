import type { IconName } from '../../components/ui/index.ts';
import type { AccentTheme, ThemeMode } from '../../shared/theme/index.ts';

export const THEMES: readonly { mode: ThemeMode; label: string; icon: IconName }[] = [
  { mode: 'system', label: 'System', icon: 'monitor' },
  { mode: 'dark', label: 'Dark', icon: 'moon' },
  { mode: 'light', label: 'Light', icon: 'sun' },
];

export const ACCENTS: readonly { id: AccentTheme; label: string }[] = [
  { id: 'ocean', label: 'Ocean Blue' },
  { id: 'violet', label: 'Violet Dusk' },
  { id: 'emerald', label: 'Emerald Night' },
  { id: 'coral', label: 'Sunset Coral' },
];
