import { setThemeMode, useTheme, type ThemeMode } from '../../shared/theme/index.ts';
import { Icon, Modal, type IconName } from '../ui/index.ts';

export type GroupSort = 'recent' | 'createdAt' | 'name';

const THEMES: readonly { mode: ThemeMode; label: string }[] = [
  { mode: 'system', label: 'System' },
  { mode: 'dark', label: 'Dark' },
  { mode: 'light', label: 'Light' },
];

const LINKS: readonly { path: string; label: string; icon: IconName }[] = [
  { path: '/account', label: 'Profile and password', icon: 'user' },
  { path: '/notifications', label: 'Notifications', icon: 'bell' },
  { path: '/calls', label: 'Call alerts and ringtone', icon: 'phone' },
];

export interface SettingsModalProps {
  open: boolean;
  onClose: () => void;
  sort: GroupSort;
  onSortChange: (sort: GroupSort) => void;
  onNavigate: (path: string) => void;
}

export function SettingsModal({ open, onClose, sort, onSortChange, onNavigate }: SettingsModalProps) {
  const { mode } = useTheme();
  return (
    <Modal open={open} onClose={onClose} title="Settings" size="sm">
      <div className="cu-settings">
        <fieldset className="cu-settings-themes">
          <legend>Theme</legend>
          {THEMES.map((theme) => (
            <label key={theme.mode}>
              <input
                type="radio"
                name="cu-theme"
                checked={mode === theme.mode}
                onChange={() => setThemeMode(theme.mode)}
              />
              {theme.label}
            </label>
          ))}
        </fieldset>
        <label className="cu-settings-row">
          Sort groups by
          <select
            className="cu-groups-select"
            value={sort}
            onChange={(event) => onSortChange(event.target.value as GroupSort)}
          >
            <option value="recent">Latest message</option>
            <option value="createdAt">Newest group</option>
            <option value="name">Name (A-Z)</option>
          </select>
        </label>
        <div>
          {LINKS.map((link) => (
            <button
              key={link.path}
              type="button"
              className="cu-popup-item"
              onClick={() => {
                onClose();
                onNavigate(link.path);
              }}
            >
              <Icon name={link.icon} />
              {link.label}
            </button>
          ))}
        </div>
      </div>
    </Modal>
  );
}
