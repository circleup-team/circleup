import { isFlagOn } from '../../shared/flags/index.ts';
import {
  setAccentTheme,
  setReducedMotion,
  setThemeMode,
  useTheme,
  type AccentTheme,
  type ThemeMode,
} from '../../shared/theme/index.ts';
import { Icon, Modal, type IconName } from '../ui/index.ts';

export type GroupSort = 'recent' | 'createdAt' | 'name';

const THEMES: readonly { mode: ThemeMode; label: string }[] = [
  { mode: 'system', label: 'System' },
  { mode: 'dark', label: 'Dark' },
  { mode: 'light', label: 'Light' },
];

const ACCENTS: readonly {
  id: AccentTheme;
  label: string;
  bg: string;
  inBubble: string;
  outBubble: string;
  dot: string;
}[] = [
  { id: 'ocean', label: 'Ocean Blue', bg: '#0e1621', inBubble: '#182533', outBubble: '#2b5278', dot: '#3390ec' },
  { id: 'violet', label: 'Violet Dusk', bg: '#131122', inBubble: '#211d38', outBubble: '#4a3b7a', dot: '#7c5cff' },
  { id: 'emerald', label: 'Emerald Night', bg: '#0d1916', inBubble: '#172b25', outBubble: '#1b5c49', dot: '#10b981' },
  { id: 'coral', label: 'Sunset Coral', bg: '#1c1215', inBubble: '#2c1c20', outBubble: '#6e353f', dot: '#f06548' },
];

const LINKS: readonly { path: string; label: string; icon: IconName; visible?: () => boolean }[] = [
  { path: '/account', label: 'Profile and password', icon: 'user' },
  { path: '/notifications', label: 'Notifications', icon: 'bell' },
  { path: '/calls', label: 'Call alerts and ringtone', icon: 'phone' },
  {
    path: '/blocked-users',
    label: 'Blocked users',
    icon: 'shield',
    visible: () => isFlagOn('FEATURE_USER_BLOCKS'),
  },
];

export interface SettingsModalProps {
  open: boolean;
  onClose: () => void;
  sort: GroupSort;
  onSortChange: (sort: GroupSort) => void;
  onNavigate: (path: string) => void;
}

export function SettingsModal({ open, onClose, sort, onSortChange, onNavigate }: SettingsModalProps) {
  const { mode, accent, reducedMotion } = useTheme();
  return (
    <Modal open={open} onClose={onClose} title="Settings" size="sm">
      <div className="cu-settings">
        <div className="cu-settings-section">
          <span className="cu-settings-label" id="cu-settings-theme-label">
            Theme
          </span>
          <div className="cu-settings-segmented" role="radiogroup" aria-labelledby="cu-settings-theme-label">
            {THEMES.map((theme) => {
              const selected = mode === theme.mode;
              return (
                <button
                  key={theme.mode}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  className={['cu-settings-seg-btn', selected ? 'cu-settings-seg-btn-active' : '']
                    .filter(Boolean)
                    .join(' ')}
                  onClick={() => setThemeMode(theme.mode)}
                >
                  {theme.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="cu-settings-section">
          <span className="cu-settings-label" id="cu-settings-accent-label">
            Chat theme
          </span>
          <div className="cu-settings-accent-grid" role="group" aria-labelledby="cu-settings-accent-label">
            {ACCENTS.map((item) => {
              const selected = accent === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-pressed={selected}
                  className={['cu-settings-accent-card', selected ? 'cu-settings-accent-card-active' : '']
                    .filter(Boolean)
                    .join(' ')}
                  style={{ '--preview-accent': item.dot } as React.CSSProperties}
                  onClick={() => setAccentTheme(item.id)}
                >
                  <span
                    className="cu-settings-accent-preview"
                    aria-hidden="true"
                    style={{ background: item.bg }}
                  >
                    <span className="cu-preview-bubble cu-preview-bubble-in" style={{ background: item.inBubble }} />
                    <span className="cu-preview-bubble cu-preview-bubble-out" style={{ background: item.outBubble }} />
                    <span className="cu-preview-dot" style={{ background: item.dot }} />
                  </span>
                  <span className="cu-settings-accent-name">{item.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="cu-settings-toggle-row">
          <div>
            <span className="cu-settings-label">Reduced motion</span>
            <span className="cu-settings-hint">Simplify transitions and animations</span>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={reducedMotion}
            aria-label="Reduced motion"
            className={['cu-switch', reducedMotion ? 'cu-switch-on' : ''].filter(Boolean).join(' ')}
            onClick={() => setReducedMotion(!reducedMotion)}
          >
            <span className="cu-switch-thumb" />
          </button>
        </div>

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

        <div className="cu-settings-links">
          {LINKS.filter((link) => (link.visible ? link.visible() : true)).map((link) => (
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
              <span className="cu-popup-label">{link.label}</span>
            </button>
          ))}
        </div>
      </div>
    </Modal>
  );
}
