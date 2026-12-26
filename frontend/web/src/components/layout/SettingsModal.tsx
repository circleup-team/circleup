import { useRef, useState, type CSSProperties, type WheelEvent } from 'react';
import { isFlagOn } from '../../shared/flags/index.ts';
import {
  ACCENT_PRESETS,
  INTERFACE_SCALE_LABELS,
  MSG_FONT_SIZE_MAX,
  MSG_FONT_SIZE_MIN,
  MSG_RADIUS_MAX,
  MSG_RADIUS_MIN,
  setAccentTheme,
  setInterfaceScale,
  setMessageCornerRadius,
  setMessageFontSize,
  setReducedMotion,
  setThemeMode,
  useTheme,
  type ThemeMode,
} from '../../shared/theme/index.ts';
import { Icon, Modal, type IconName } from '../ui/index.ts';
import {
  AppearanceLivePreview,
  ChatThemesSubView,
  ChatWallpaperSubView,
  NameColorSubView,
} from './SettingsAppearanceViews.tsx';
import './settings.css';

export type GroupSort = 'recent' | 'createdAt' | 'name';

type AppearanceView = 'home' | 'chatThemes' | 'wallpaper' | 'nameColor';

const THEMES: readonly { mode: ThemeMode; label: string }[] = [
  { mode: 'system', label: 'System' },
  { mode: 'dark', label: 'Dark' },
  { mode: 'light', label: 'Light' },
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

function SettingsContent({
  sort,
  onSortChange,
  onClose,
  onNavigate,
}: Omit<SettingsModalProps, 'open'>) {
  const {
    mode,
    dark,
    accent,
    reducedMotion,
    msgRadius,
    msgFontSize,
    interfaceScale,
    wallpaper,
    nameColor,
  } = useTheme();
  const [view, setView] = useState<AppearanceView>('home');
  const [navDir, setNavDir] = useState<'forward' | 'back' | null>(null);
  const [scaleExpanded, setScaleExpanded] = useState(false);
  const cardsRowRef = useRef<HTMLDivElement | null>(null);

  function goTo(next: AppearanceView, dir: 'forward' | 'back') {
    setNavDir(dir);
    setView(next);
  }

  function handleCardsWheel(event: WheelEvent<HTMLDivElement>) {
    const row = cardsRowRef.current;
    if (!row || event.deltaY === 0 || row.scrollWidth <= row.clientWidth) return;
    if (Math.abs(event.deltaY) > Math.abs(event.deltaX)) {
      row.scrollLeft += event.deltaY;
      event.preventDefault();
    }
  }

  const animClass =
    navDir === 'forward'
      ? 'cu-settings-pane-forward'
      : navDir === 'back'
        ? 'cu-settings-pane-back'
        : '';

  if (view === 'chatThemes') {
    return (
      <div key="chatThemes" className={['cu-appearance-shell', animClass].filter(Boolean).join(' ')}>
        <ChatThemesSubView
          accent={accent}
          msgRadius={msgRadius}
          msgFontSize={msgFontSize}
          onBack={() => goTo('home', 'back')}
          onClose={onClose}
        />
      </div>
    );
  }

  if (view === 'wallpaper') {
    return (
      <div key="wallpaper" className={['cu-appearance-shell', animClass].filter(Boolean).join(' ')}>
        <ChatWallpaperSubView
          dark={dark}
          accent={accent}
          msgRadius={msgRadius}
          msgFontSize={msgFontSize}
          wallpaper={wallpaper}
          onBack={() => goTo('home', 'back')}
          onClose={onClose}
        />
      </div>
    );
  }

  if (view === 'nameColor') {
    return (
      <div key="nameColor" className={['cu-appearance-shell', animClass].filter(Boolean).join(' ')}>
        <NameColorSubView
          dark={dark}
          nameColor={nameColor}
          onBack={() => goTo('home', 'back')}
          onClose={onClose}
        />
      </div>
    );
  }

  const scaleLabel =
    INTERFACE_SCALE_LABELS.find((item) => item.id === interfaceScale)?.label ?? 'Default';

  return (
    <div key="home" className={['cu-appearance-shell', animClass].filter(Boolean).join(' ')}>
      <div className="cu-appearance-header">
        <button
          type="button"
          className="cu-appearance-back"
          aria-label="Back"
          onClick={onClose}
        >
          <Icon name="chevronLeft" size={20} />
        </button>
        <h3 className="cu-appearance-title">Appearance</h3>
        <button
          type="button"
          className="cu-icon-close"
          aria-label="Close dialog"
          onClick={onClose}
        >
          ×
        </button>
      </div>

      <AppearanceLivePreview
        dark={dark}
        accent={accent}
        msgRadius={msgRadius}
        msgFontSize={msgFontSize}
        wallpaper={wallpaper}
        nameColor={nameColor}
      />

      <div
        ref={cardsRowRef}
        className="cu-theme-cards-row"
        role="group"
        aria-label="Chat themes"
        onWheel={handleCardsWheel}
      >
        {ACCENT_PRESETS.map((item) => {
          const selected = accent === item.id;
          return (
            <button
              key={item.id}
              type="button"
              aria-label={item.label}
              aria-pressed={selected}
              title={item.label}
              className={['cu-theme-card', selected ? 'cu-theme-card-active' : '']
                .filter(Boolean)
                .join(' ')}
              style={{
                background: item.bg,
                '--preview-accent': item.dot,
              } as CSSProperties}
              onClick={() => setAccentTheme(item.id)}
            >
              <span className="cu-theme-card-pills" aria-hidden="true">
                <span
                  className="cu-theme-card-pill cu-theme-card-pill-out"
                  style={{ background: item.bubbleGradient }}
                />
                <span
                  className="cu-theme-card-pill cu-theme-card-pill-in"
                  style={{ background: item.inBubble }}
                />
              </span>
              <span className="cu-theme-card-emoji" aria-hidden="true">
                {item.emoji}
              </span>
              <span className="cu-sr-only">{item.label}</span>
            </button>
          );
        })}
      </div>

      <div className="cu-settings-groups">
        {/* Group 1: Navigation rows */}
        <div className="cu-settings-group">
          <button
            type="button"
            className="cu-settings-pill-row"
            onClick={() => goTo('chatThemes', 'forward')}
          >
            <span className="cu-settings-pill-icon">
              <Icon name="brush" size={20} />
            </span>
            <span className="cu-settings-pill-label">Chat Themes</span>
          </button>

          <button
            type="button"
            className="cu-settings-pill-row"
            onClick={() => goTo('wallpaper', 'forward')}
          >
            <span className="cu-settings-pill-icon">
              <Icon name="image" size={20} />
            </span>
            <span className="cu-settings-pill-label">Chat Wallpaper</span>
          </button>

          <button
            type="button"
            className="cu-settings-pill-row"
            onClick={() => goTo('nameColor', 'forward')}
          >
            <span className="cu-settings-pill-icon">
              <Icon name="palette" size={20} />
            </span>
            <span className="cu-settings-pill-label">Your Name Color</span>
          </button>
        </div>

        {/* Group 2: Theme toggles */}
        <div className="cu-settings-group">
          <button
            type="button"
            role="switch"
            aria-checked={dark}
            className="cu-settings-pill-row"
            onClick={() => setThemeMode(dark ? 'light' : 'dark')}
          >
            <span
              className={['cu-night-checkbox', dark ? 'cu-night-checkbox-checked' : '']
                .filter(Boolean)
                .join(' ')}
              aria-hidden="true"
            >
              {dark && <Icon name="check" size={14} />}
            </span>
            <span className="cu-settings-pill-label">Switch to Night Mode</span>
          </button>

          <button
            type="button"
            role="switch"
            aria-checked={mode === 'system'}
            className="cu-settings-pill-row"
            onClick={() => setThemeMode(mode === 'system' ? (dark ? 'dark' : 'light') : 'system')}
          >
            <span className="cu-settings-pill-icon">
              <Icon name="moon" size={20} />
            </span>
            <span className="cu-settings-pill-label">Auto-Night Mode</span>
            <span className="cu-settings-pill-value">{mode === 'system' ? 'On' : 'Off'}</span>
          </button>
        </div>

        {/* Group 3: Scale */}
        <div className="cu-settings-group">
          <button
            type="button"
            aria-expanded={scaleExpanded}
            className="cu-settings-pill-row"
            onClick={() => setScaleExpanded((open) => !open)}
          >
            <span className="cu-settings-pill-icon">
              <Icon name="expand" size={20} />
            </span>
            <span className="cu-settings-pill-label">Interface scale</span>
            <span className="cu-settings-pill-value">{scaleLabel}</span>
          </button>

          {scaleExpanded && (
            <div className="cu-settings-segmented" role="group" aria-label="Interface scale options">
              {INTERFACE_SCALE_LABELS.map((item) => {
                const selected = interfaceScale === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    aria-pressed={selected}
                    className={['cu-settings-seg-btn', selected ? 'cu-settings-seg-btn-active' : '']
                      .filter(Boolean)
                      .join(' ')}
                    onClick={() => setInterfaceScale(item.id)}
                  >
                    {item.label}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Preserved appearance & account settings */}
      <div className="cu-settings-more">
        <div className="cu-settings-segmented" role="radiogroup" aria-label="Theme mode">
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

        <label className="cu-slider-card">
          <span className="cu-slider-head">
            <span>Message corners</span>
            <span className="cu-slider-value">{msgRadius}px</span>
          </span>
          <input
            type="range"
            className="cu-slider"
            min={MSG_RADIUS_MIN}
            max={MSG_RADIUS_MAX}
            value={msgRadius}
            onChange={(event) => setMessageCornerRadius(Number(event.target.value))}
          />
        </label>

        <label className="cu-slider-card">
          <span className="cu-slider-head">
            <span>Message text size</span>
            <span className="cu-slider-value">{msgFontSize}px</span>
          </span>
          <input
            type="range"
            className="cu-slider"
            min={MSG_FONT_SIZE_MIN}
            max={MSG_FONT_SIZE_MAX}
            value={msgFontSize}
            onChange={(event) => setMessageFontSize(Number(event.target.value))}
          />
        </label>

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
    </div>
  );
}

export function SettingsModal({ open, onClose, sort, onSortChange, onNavigate }: SettingsModalProps) {
  return (
    <Modal open={open} onClose={onClose} title="Settings" size="lg" className="cu-settings-modal" hideHeader>
      {open && (
        <SettingsContent
          sort={sort}
          onSortChange={onSortChange}
          onClose={onClose}
          onNavigate={onNavigate}
        />
      )}
    </Modal>
  );
}
