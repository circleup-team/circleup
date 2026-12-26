import { useContext, useState, type CSSProperties } from 'react';
import { AuthContext } from '../../shared/auth/index.ts';
import { UserAvatar } from '../../shared/photos/index.ts';
import {
  ACCENT_PRESETS,
  DEFAULT_WALLPAPER,
  MSG_FONT_SIZE_MAX,
  MSG_FONT_SIZE_MIN,
  MSG_RADIUS_MAX,
  MSG_RADIUS_MIN,
  NAME_COLOR_PRESETS,
  WALLPAPER_PRESETS,
  resetChatWallpaper,
  resolveWallpaperBackground,
  setAccentTheme,
  setChatWallpaper,
  setMessageCornerRadius,
  setMessageFontSize,
  setNameColor,
  type AccentTheme,
  type NameColorId,
  type NameColorTab,
  type WallpaperId,
  type WallpaperPreference,
} from '../../shared/theme/index.ts';
import { Button, Icon, Modal } from '../ui/index.ts';

export interface AppearanceLivePreviewProps {
  dark: boolean;
  accent: AccentTheme;
  msgRadius: number;
  msgFontSize: number;
  wallpaper: WallpaperPreference;
  nameColor: NameColorId;
}

/** Full-width doodle wallpaper chat preview with quoted reply and solid accent outgoing bubble. */
export function AppearanceLivePreview({
  dark,
  accent,
  msgRadius,
  msgFontSize,
  wallpaper,
  nameColor,
}: AppearanceLivePreviewProps) {
  const gradient = resolveWallpaperBackground(wallpaper, dark);
  const accentDot = ACCENT_PRESETS.find((item) => item.id === accent)?.dot ?? '#2b85f0';
  const customNameColor = NAME_COLOR_PRESETS.find((item) => item.id === nameColor)?.color;
  const replyColor = customNameColor ?? accentDot;
  const tailRadius = `${Math.max(4, Math.round(msgRadius / 3))}px`;

  return (
    <div className="cu-appearance-preview" aria-label="Appearance live preview">
      <div
        className="cu-appearance-preview-bg"
        aria-hidden="true"
        style={{
          background: gradient === 'none' ? 'var(--chat-bg)' : gradient,
          filter: wallpaper.blurred && gradient !== 'none' ? 'blur(10px)' : 'none',
        }}
      />
      <div
        className="cu-appearance-preview-doodle"
        aria-hidden="true"
        style={{ opacity: wallpaper.pattern ? undefined : 0 }}
      />
      <div
        className="cu-preview-msg cu-preview-msg-in"
        style={{
          borderRadius: `${msgRadius}px`,
          borderBottomLeftRadius: tailRadius,
          fontSize: `${msgFontSize}px`,
        }}
      >
        <div
          className="cu-preview-reply"
          style={{
            borderLeftColor: replyColor,
            background: `color-mix(in srgb, ${replyColor} 14%, transparent)`,
          }}
        >
          <span className="cu-preview-reply-sender" style={{ color: replyColor }}>
            Vikas
          </span>
          <span className="cu-preview-reply-text">Good morning! 👋</span>
        </div>
        <div className="cu-preview-msg-body-row">
          <span>Do you know what time it is?</span>
          <span className="cu-preview-msg-time">9:48 AM</span>
        </div>
      </div>
      <div
        className="cu-preview-msg cu-preview-msg-out"
        style={{
          background: accentDot,
          borderRadius: `${Math.max(12, msgRadius)}px`,
          borderBottomRightRadius: tailRadius,
          fontSize: `${msgFontSize}px`,
        }}
      >
        It&apos;s morning in Tokyo
      </div>
    </div>
  );
}

export interface ChatThemesSubViewProps {
  accent: AccentTheme;
  msgRadius: number;
  msgFontSize: number;
  onBack: () => void;
  onClose?: () => void;
}

/** Palette and bubble tuning sub-view opened from the Chat Themes row. */
export function ChatThemesSubView({
  accent,
  msgRadius,
  msgFontSize,
  onBack,
  onClose,
}: ChatThemesSubViewProps) {
  return (
    <div className="cu-settings-pane">
      <div className="cu-appearance-header">
        <button
          type="button"
          className="cu-appearance-back"
          aria-label="Back to Appearance"
          onClick={onBack}
        >
          <Icon name="chevronLeft" size={20} />
        </button>
        <h3 className="cu-appearance-title">Chat Themes</h3>
        {onClose && (
          <button
            type="button"
            className="cu-icon-close"
            aria-label="Close dialog"
            onClick={onClose}
          >
            ×
          </button>
        )}
      </div>

      <div className="cu-settings-pane-body">
        <div className="cu-themes-grid" role="group" aria-label="All chat themes">
          {ACCENT_PRESETS.map((item) => {
            const selected = accent === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-pressed={selected}
                className={['cu-theme-card', selected ? 'cu-theme-card-active' : '']
                  .filter(Boolean)
                  .join(' ')}
                style={{
                  width: '100%',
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
      </div>
    </div>
  );
}

export interface ChatWallpaperSubViewProps {
  dark: boolean;
  accent: AccentTheme;
  msgRadius: number;
  msgFontSize: number;
  wallpaper: WallpaperPreference;
  onBack: () => void;
  onClose?: () => void;
}

/** 3-column CircleUp wallpaper picker with Pattern / Color / Blurred live preview modal. */
export function ChatWallpaperSubView({
  dark,
  accent,
  msgRadius,
  msgFontSize,
  wallpaper,
  onBack,
  onClose,
}: ChatWallpaperSubViewProps) {
  const [previewDraft, setPreviewDraft] = useState<WallpaperPreference | null>(null);

  function openTilePreview(id: WallpaperId) {
    setPreviewDraft({
      id,
      pattern: id === wallpaper.id ? wallpaper.pattern : true,
      color: id === wallpaper.id ? wallpaper.color : true,
      blurred: id === wallpaper.id ? wallpaper.blurred : false,
    });
  }

  function applyDraft() {
    if (!previewDraft) return;
    setChatWallpaper(previewDraft);
    setPreviewDraft(null);
  }

  const previewPreset = previewDraft
    ? WALLPAPER_PRESETS.find((item) => item.id === previewDraft.id) ?? WALLPAPER_PRESETS[0]!
    : null;

  return (
    <div className="cu-settings-pane">
      <div className="cu-appearance-header">
        <button
          type="button"
          className="cu-appearance-back"
          aria-label="Back to Appearance"
          onClick={onBack}
        >
          <Icon name="chevronLeft" size={20} />
        </button>
        <h3 className="cu-appearance-title">Chat Wallpaper</h3>
        {onClose && (
          <button
            type="button"
            className="cu-icon-close"
            aria-label="Close dialog"
            onClick={onClose}
          >
            ×
          </button>
        )}
      </div>

      <div className="cu-settings-pane-body">
        <button
          type="button"
          className="cu-settings-action-row"
          onClick={() => resetChatWallpaper()}
        >
          <span>Reset Chat Wallpaper</span>
          {wallpaper.id !== DEFAULT_WALLPAPER.id && <span>Default</span>}
        </button>

        <div className="cu-wallpaper-grid" role="list" aria-label="Built-in chat wallpapers">
          {WALLPAPER_PRESETS.map((preset) => {
            const active = wallpaper.id === preset.id;
            const tileBg = dark ? preset.darkGradient : preset.lightGradient;
            return (
              <button
                key={preset.id}
                type="button"
                role="listitem"
                aria-pressed={active}
                className={['cu-wallpaper-tile', active ? 'cu-wallpaper-tile-active' : '']
                  .filter(Boolean)
                  .join(' ')}
                style={tileBg === 'none' ? undefined : { background: tileBg }}
                onClick={() => openTilePreview(preset.id)}
              >
                <span className="cu-wallpaper-tile-pattern" aria-hidden="true" />
                {active && (
                  <span className="cu-wallpaper-tile-check" aria-hidden="true">
                    <Icon name="check" size={14} />
                  </span>
                )}
                <span className="cu-wallpaper-tile-label">{preset.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      <Modal
        open={previewDraft !== null}
        onClose={() => setPreviewDraft(null)}
        title={previewPreset?.label ?? 'Wallpaper preview'}
        subtitle="Preview before applying to all CircleUp chats."
        size="sm"
        footer={
          <>
            <Button variant="secondary" size="sm" onClick={() => setPreviewDraft(null)}>
              Cancel
            </Button>
            <Button variant="primary" size="sm" onClick={applyDraft}>
              Apply for All Chats
            </Button>
          </>
        }
      >
        {previewDraft && (
          <div className="cu-settings-pane" style={{ gap: '12px' }}>
            <div style={{ borderRadius: '12px', overflow: 'hidden' }}>
              <AppearanceLivePreview
                dark={dark}
                accent={accent}
                msgRadius={msgRadius}
                msgFontSize={msgFontSize}
                wallpaper={previewDraft}
                nameColor="default"
              />
            </div>
            <div className="cu-wallpaper-toggles" role="group" aria-label="Wallpaper options">
              <button
                type="button"
                aria-pressed={previewDraft.pattern}
                className={[
                  'cu-wallpaper-toggle-chip',
                  previewDraft.pattern ? 'cu-wallpaper-toggle-chip-on' : '',
                ]
                  .filter(Boolean)
                  .join(' ')}
                onClick={() =>
                  setPreviewDraft((prev) => (prev ? { ...prev, pattern: !prev.pattern } : null))
                }
              >
                <Icon name="image" size={15} />
                <span>Pattern</span>
              </button>
              <button
                type="button"
                aria-pressed={previewDraft.color}
                className={[
                  'cu-wallpaper-toggle-chip',
                  previewDraft.color ? 'cu-wallpaper-toggle-chip-on' : '',
                ]
                  .filter(Boolean)
                  .join(' ')}
                onClick={() =>
                  setPreviewDraft((prev) => (prev ? { ...prev, color: !prev.color } : null))
                }
              >
                <Icon name="sun" size={15} />
                <span>Color</span>
              </button>
              <button
                type="button"
                aria-pressed={previewDraft.blurred}
                className={[
                  'cu-wallpaper-toggle-chip',
                  previewDraft.blurred ? 'cu-wallpaper-toggle-chip-on' : '',
                ]
                  .filter(Boolean)
                  .join(' ')}
                onClick={() =>
                  setPreviewDraft((prev) => (prev ? { ...prev, blurred: !prev.blurred } : null))
                }
              >
                <Icon name="settings" size={15} />
                <span>Blurred</span>
              </button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}

export interface NameColorSubViewProps {
  dark: boolean;
  nameColor: NameColorId;
  onBack: () => void;
  onClose?: () => void;
}

/** Profile & Name color customizer persisted strictly client-side in localStorage. */
export function NameColorSubView({ dark, nameColor, onBack, onClose }: NameColorSubViewProps) {
  const auth = useContext(AuthContext);
  const displayName = auth?.user?.name?.trim() || 'CircleUp Member';
  const avatarId = auth?.user?.id || 'preview-member';

  const [tab, setTab] = useState<NameColorTab>('profile');
  const [draftColor, setDraftColor] = useState<NameColorId>(nameColor);

  const preset = NAME_COLOR_PRESETS.find((item) => item.id === draftColor) ?? null;
  const bannerStyle: CSSProperties | undefined =
    tab === 'profile' && preset
      ? { background: dark ? preset.bannerDark : preset.bannerLight }
      : undefined;
  const tintedBanner = Boolean(tab === 'profile' && preset);

  function applyStyle() {
    setNameColor(draftColor);
    onBack();
  }

  function resetStyle() {
    setDraftColor('default');
    setNameColor('default');
  }

  return (
    <div className="cu-settings-pane">
      <div className="cu-appearance-header">
        <button
          type="button"
          className="cu-appearance-back"
          aria-label="Back to Appearance"
          onClick={onBack}
        >
          <Icon name="chevronLeft" size={20} />
        </button>
        <h3 className="cu-appearance-title">Your Name Color</h3>
        <Button variant="primary" size="sm" onClick={applyStyle}>
          Apply Style
        </Button>
        {onClose && (
          <button
            type="button"
            className="cu-icon-close"
            aria-label="Close dialog"
            onClick={onClose}
          >
            ×
          </button>
        )}
      </div>

      <div className="cu-settings-pane-body">
        <div
          className="cu-settings-segmented"
          style={{ gridTemplateColumns: 'repeat(2, minmax(0, 1fr))' }}
          role="tablist"
          aria-label="Color preview mode"
        >
          {(['profile', 'name'] as const).map((nextTab) => {
            const active = tab === nextTab;
            return (
              <button
                key={nextTab}
                type="button"
                role="tab"
                aria-selected={active}
                className={['cu-settings-seg-btn', active ? 'cu-settings-seg-btn-active' : '']
                  .filter(Boolean)
                  .join(' ')}
                onClick={() => setTab(nextTab)}
              >
                {nextTab === 'profile' ? 'Profile' : 'Name'}
              </button>
            );
          })}
        </div>

        <div
          className={[
            'cu-profile-preview-banner',
            tintedBanner ? 'cu-profile-preview-banner-tinted' : '',
          ]
            .filter(Boolean)
            .join(' ')}
          style={bannerStyle}
        >
          <UserAvatar id={avatarId} name={displayName} size={64} online />
          <p
            className="cu-profile-preview-name"
            style={tab === 'name' && preset ? { color: preset.color } : undefined}
          >
            {displayName}
          </p>
          <span className="cu-profile-preview-status">online</span>
        </div>

        <div className="cu-swatch-row" role="radiogroup" aria-label="Choose profile and name color">
          {NAME_COLOR_PRESETS.map((item) => {
            const selected = draftColor === item.id;
            return (
              <button
                key={item.id}
                type="button"
                role="radio"
                aria-checked={selected}
                aria-label={item.label}
                title={item.label}
                className={['cu-swatch-btn', selected ? 'cu-swatch-btn-active' : '']
                  .filter(Boolean)
                  .join(' ')}
                style={{ background: item.color }}
                onClick={() => setDraftColor(item.id)}
              />
            );
          })}
        </div>

        <button type="button" className="cu-settings-action-row" onClick={resetStyle}>
          <span>Reset Profile Color</span>
          {draftColor !== 'default' && <span>Default</span>}
        </button>
      </div>
    </div>
  );
}
