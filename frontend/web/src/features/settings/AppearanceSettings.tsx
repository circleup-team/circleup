import type { CSSProperties } from 'react';
import { Icon } from '../../components/ui/index.ts';
import { groupSort, usePreference, type GroupSort } from '../../shared/preferences/index.ts';
import {
  setAccentTheme,
  setReducedMotion,
  setThemeMode,
  useTheme,
  type AccentTheme,
} from '../../shared/theme/index.ts';
import { ACCENTS, THEMES } from './appearanceChoices.ts';
import { Switch } from './Switch.tsx';

const PREVIEW: Record<AccentTheme, { accent: string; from: string; to: string }> = {
  ocean: { accent: '#3390ec', from: '#2f7fd0', to: '#8a5cc7' },
  violet: { accent: '#7c5cff', from: '#7c5cff', to: '#c04fb4' },
  emerald: { accent: '#10b981', from: '#10a877', to: '#2b7fa8' },
  coral: { accent: '#f06548', from: '#f06548', to: '#b8479a' },
};

export function AppearanceSettings() {
  const { mode, accent, reducedMotion } = useTheme();
  const sort = usePreference(groupSort);
  return (
    <>
      <section className="cu-settings-group cu-settings-padded" aria-labelledby="cu-settings-theme-label">
        <h2 className="cu-settings-heading" id="cu-settings-theme-label">
          Theme
        </h2>
        <div className="cu-settings-segmented" role="radiogroup" aria-labelledby="cu-settings-theme-label">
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
      </section>

      <section className="cu-settings-group cu-settings-padded" aria-labelledby="cu-settings-accent-label">
        <h2 className="cu-settings-heading" id="cu-settings-accent-label">
          Colour theme
        </h2>
        <div className="cu-settings-accent-grid" role="group" aria-labelledby="cu-settings-accent-label">
          {ACCENTS.map(({ id, label }) => {
            const { accent: colour, from, to } = PREVIEW[id];
            return (
              <button
                key={id}
                type="button"
                aria-pressed={accent === id}
                className={`cu-settings-accent-card${accent === id ? ' cu-settings-accent-card-active' : ''}`}
                style={{ '--preview-accent': colour, '--preview-from': from, '--preview-to': to } as CSSProperties}
                onClick={() => setAccentTheme(id)}
              >
                <span className="cu-settings-accent-preview" aria-hidden="true">
                  <span className="cu-preview-bubble cu-preview-bubble-in" />
                  <span className="cu-preview-bubble cu-preview-bubble-out" />
                </span>
                <span className="cu-settings-accent-name">{label}</span>
              </button>
            );
          })}
        </div>
      </section>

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
        <Switch
          label="Reduced motion"
          hint="Fewer transitions and animations"
          on={reducedMotion}
          onChange={setReducedMotion}
        />
      </section>
    </>
  );
}
