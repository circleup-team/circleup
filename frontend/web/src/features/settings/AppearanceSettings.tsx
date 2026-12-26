import { useRef, useState, type CSSProperties, type WheelEvent } from 'react';
import { Icon } from '../../components/ui/index.ts';
import { groupSort, timeFormat, usePreference, type GroupSort, type TimeFormat } from '../../shared/preferences/index.ts';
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
} from '../../shared/theme/index.ts';
import { THEMES } from './appearanceChoices.ts';
import {
  AppearanceLivePreview,
  ChatThemesSubView,
  ChatWallpaperSubView,
  NameColorSubView,
} from './AppearanceSubViews.tsx';
import { Switch } from './Switch.tsx';

type AppearanceView = 'home' | 'chatThemes' | 'wallpaper' | 'nameColor';

export function AppearanceSettings() {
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
  const sort = usePreference(groupSort);
  const clock = usePreference(timeFormat);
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
        />
      </div>
    );
  }

  const scaleLabel =
    INTERFACE_SCALE_LABELS.find((item) => item.id === interfaceScale)?.label ?? 'Default';

  return (
    <div key="home" className={['cu-appearance-shell', animClass].filter(Boolean).join(' ')}>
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
        aria-label="Colour theme"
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
        <div className="cu-settings-pill-group">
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

        <div className="cu-settings-pill-group">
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

        <div className="cu-settings-pill-group">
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

      <div className="cu-settings-more">
        <div className="cu-settings-segmented" role="radiogroup" aria-label="Theme">
          {THEMES.map((theme) => (
            <button
              key={theme.mode}
              type="button"
              role="radio"
              aria-checked={mode === theme.mode}
              className={`cu-settings-seg-btn${mode === theme.mode ? ' cu-settings-seg-btn-active' : ''}`}
              onClick={() => setThemeMode(theme.mode)}
            >
              <Icon name={theme.icon} size={18} />
              {theme.label}
            </button>
          ))}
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

        <section className="cu-settings-group">
          <label className="cu-settings-choice cu-settings-select">
            <span>Sort groups by</span>
            <select
              className="cu-groups-select"
              value={sort}
              onChange={(event) => groupSort.set(event.target.value as GroupSort)}
            >
              <option value="recent">Latest message</option>
              <option value="createdAt">Newest group</option>
              <option value="name">Name (A-Z)</option>
            </select>
          </label>
          <label className="cu-settings-choice cu-settings-select">
            <span>Time format</span>
            <select
              className="cu-groups-select"
              value={clock}
              onChange={(event) => timeFormat.set(event.target.value as TimeFormat)}
            >
              <option value="24h">24-hour (14:05)</option>
              <option value="12h">12-hour (2:05 PM)</option>
            </select>
          </label>
          <Switch
            label="Reduced motion"
            hint="Fewer transitions and animations"
            on={reducedMotion}
            onChange={setReducedMotion}
          />
        </section>
      </div>
    </div>
  );
}
