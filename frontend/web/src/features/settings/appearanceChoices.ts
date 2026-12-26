import type { IconName } from '../../components/ui/index.ts';
import { ACCENT_PRESETS, type AccentTheme, type ThemeMode } from '../../shared/theme/index.ts';

export const THEMES: readonly { mode: ThemeMode; label: string; icon: IconName }[] = [
  { mode: 'system', label: 'System', icon: 'monitor' },
  { mode: 'dark', label: 'Dark', icon: 'moon' },
  { mode: 'light', label: 'Light', icon: 'sun' },
];

export const ACCENTS: readonly { id: AccentTheme; label: string }[] = ACCENT_PRESETS.map(
  ({ id, label }) => ({ id, label }),
);
