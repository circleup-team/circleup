import { useState } from 'react';
import { isFlagOn } from '../../shared/flags/index.ts';
import { PasswordForm } from '../auth/ProfileForms.tsx';
import { SettingsRow } from './SettingsRow.tsx';

export function PrivacySettings({ onNavigate }: { onNavigate: (path: string) => void }) {
  const [passwordOpen, setPasswordOpen] = useState(false);
  return (
    <>
      <section className="cu-settings-group">
        {isFlagOn('FEATURE_USER_BLOCKS') && (
          <SettingsRow icon="shield" label="Blocked users" onClick={() => onNavigate('/blocked-users')} />
        )}
        <SettingsRow
          icon="lock"
          label="Change password"
          expanded={passwordOpen}
          onClick={() => setPasswordOpen(!passwordOpen)}
        />
        {passwordOpen && <PasswordForm />}
      </section>
    </>
  );
}
