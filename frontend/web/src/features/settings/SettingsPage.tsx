import { useState, useSyncExternalStore } from 'react';
import { Alert } from '../../components/ui/index.ts';
import { presentAuthError, useAuth } from '../../shared/auth/index.ts';
import { isFlagOn } from '../../shared/flags/index.ts';
import { useTheme } from '../../shared/theme/index.ts';
import { ProfileForm } from '../auth/ProfileForms.tsx';
import { ProfilePhoto } from '../auth/ProfilePhoto.tsx';
import { ACCENTS, THEMES } from './appearanceChoices.ts';
import { AppearanceSettings } from './AppearanceSettings.tsx';
import { NotificationSettings } from './NotificationSettings.tsx';
import { PrivacySettings } from './PrivacySettings.tsx';
import { SettingsRow } from './SettingsRow.tsx';
import { SETTINGS_SECTIONS, type SettingsSectionId } from './settingsSections.ts';
import { StorageSettings } from './StorageSettings.tsx';
import './settings.css';
import { BRAND_NAME } from '../../shared/brand.ts';

declare const __APP_VERSION__: string | undefined;
const APP_VERSION = typeof __APP_VERSION__ === 'undefined' ? 'development' : __APP_VERSION__;

export interface SettingsPageProps {
  /** Without one: the header and the menu. */
  section?: SettingsSectionId;
  onNavigate: (path: string) => void;
}

/** Your own page: who you are, then a menu of settings, then the way out. */
export function SettingsPage({ section, onNavigate }: SettingsPageProps) {
  const { user } = useAuth();
  if (!user) return null;
  return (
    <div className={section === 'appearance' ? 'cu-settings-page cu-settings-page-wide' : 'cu-settings-page'}>
      {section === undefined && <SettingsHome onNavigate={onNavigate} />}
      {section === 'profile' && (
        <>
          <div className="cu-settings-hero">
            <ProfilePhoto removable />
          </div>
          <section className="cu-settings-group">
            <ProfileForm key={user.id} />
          </section>
        </>
      )}
      {section === 'appearance' && <AppearanceSettings />}
      {section === 'privacy' && <PrivacySettings onNavigate={onNavigate} />}
      {section === 'notifications' && <NotificationSettings />}
      {section === 'storage' && <StorageSettings />}
      {section === 'language' && <LanguageSettings />}
      {section === 'help' && <HelpSettings onNavigate={onNavigate} />}
    </div>
  );
}

const subscribeNetwork = (listener: () => void) => {
  window.addEventListener('online', listener);
  window.addEventListener('offline', listener);
  return () => {
    window.removeEventListener('online', listener);
    window.removeEventListener('offline', listener);
  };
};

function SettingsHome({ onNavigate }: { onNavigate: (path: string) => void }) {
  const { user, isAdmin, logout } = useAuth();
  const { mode, accent } = useTheme();
  const online = useSyncExternalStore(subscribeNetwork, () => navigator.onLine, () => true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!user) return null;

  async function signOut() {
    setError(null);
    setBusy(true);
    try {
      await logout();
      onNavigate('/login');
    } catch (err) {
      setError(presentAuthError(err, 'Unable to sign out cleanly.').summary);
    } finally {
      setBusy(false);
    }
  }

  const values: Partial<Record<SettingsSectionId, string>> = {
    appearance: `${THEMES.find((theme) => theme.mode === mode)?.label}, ${ACCENTS.find((item) => item.id === accent)?.label}`,
    language: 'English',
  };

  return (
    <>
      <header className="cu-settings-hero">
        <ProfilePhoto />
        <h2 className="cu-settings-name">{user.name}</h2>
        <p className={online ? 'cu-settings-online' : undefined}>{online ? 'online' : 'waiting for network…'}</p>
        <p className="cu-settings-contact">
          <span>{user.phone}</span>
          <span>{user.email}</span>
        </p>
      </header>
      <nav className="cu-settings-group" aria-label="Settings">
        {SETTINGS_SECTIONS.map(({ id, label, icon }) => (
          <SettingsRow
            key={id}
            icon={icon}
            label={label}
            value={values[id]}
            onClick={() => onNavigate(`/settings/${id}`)}
          />
        ))}
      </nav>
      {isAdmin && (
        <div className="cu-settings-group">
          <SettingsRow icon="shield" label="Admin portal" onClick={() => onNavigate('/admin')} />
        </div>
      )}
      {error && <Alert tone="danger">{error}</Alert>}
      <div className="cu-settings-group">
        <SettingsRow icon="leave" label="Sign out" danger disabled={busy} onClick={() => void signOut()} />
      </div>
    </>
  );
}

function LanguageSettings() {
  return (
    <section className="cu-settings-group">
      <label className="cu-settings-choice">
        <input type="radio" name="language" checked readOnly />
        <span>
          English
          <small>The only language for now</small>
        </span>
      </label>
    </section>
  );
}

function HelpSettings({ onNavigate }: { onNavigate: (path: string) => void }) {
  return (
    <>
      <div className="cu-settings-group">
        <SettingsRow icon="play" label="Take the tour" onClick={() => onNavigate('/tour')} />
      </div>
      <section className="cu-settings-group cu-settings-about">
        <h2>{BRAND_NAME}</h2>
        <p>
          One place for your groups: chat, calls, events, shared expenses{isFlagOn('FEATURE_CHAT_PHOTOS') ? ', photos' : ''} and
          live location.
        </p>
        <p>
          To share something in a group, use the paper clip next to the message box. To block or call someone, open the
          group's info and choose the person.
        </p>
        <p className="cu-settings-version">Version {APP_VERSION}</p>
      </section>
    </>
  );
}
