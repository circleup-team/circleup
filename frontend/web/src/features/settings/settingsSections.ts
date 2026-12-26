import type { IconName } from '../../components/ui/index.ts';

export type SettingsSectionId =
  | 'profile'
  | 'appearance'
  | 'privacy'
  | 'notifications'
  | 'storage'
  | 'language'
  | 'help';

export const SETTINGS_SECTIONS: readonly { id: SettingsSectionId; label: string; icon: IconName }[] = [
  { id: 'profile', label: 'My Profile', icon: 'user' },
  { id: 'appearance', label: 'Appearance', icon: 'palette' },
  { id: 'privacy', label: 'Privacy and Security', icon: 'lock' },
  { id: 'notifications', label: 'Notifications and Sounds', icon: 'bell' },
  { id: 'storage', label: 'Data and Storage', icon: 'database' },
  { id: 'language', label: 'Language', icon: 'globe' },
  { id: 'help', label: 'Help', icon: 'help' },
];
