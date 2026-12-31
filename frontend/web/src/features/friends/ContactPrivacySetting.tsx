import { useEffect, useMemo, useState } from 'react';
import { Alert, useToast } from '../../components/ui/index.ts';
import { useAuth } from '../../shared/auth/index.ts';
import { createFriendsClient } from './friendsClient.ts';
import type { ContactPolicy, PrivacySettingsDto } from './types.ts';

const CHOICES: { value: ContactPolicy; label: string }[] = [
  { value: 'EVERYONE', label: 'Everyone' },
  { value: 'FRIENDS_AND_GROUPS', label: 'Friends and people in my groups' },
  { value: 'FRIENDS_ONLY', label: 'Friends only' },
];

const QUESTIONS: { key: keyof PrivacySettingsDto; title: string }[] = [
  { key: 'dmPolicy', title: 'Who can message me' },
  { key: 'callPolicy', title: 'Who can call me' },
];

export interface ContactPrivacySettingProps {
  /** Known already (tests). */
  initial?: PrivacySettingsDto;
}

/** Who may message and call me. A choice is saved at once. */
export function ContactPrivacySetting({ initial }: ContactPrivacySettingProps) {
  const { authorizedFetch } = useAuth();
  const { showNotice } = useToast();
  const client = useMemo(() => createFriendsClient(authorizedFetch), [authorizedFetch]);
  const [settings, setSettings] = useState<PrivacySettingsDto | null>(initial ?? null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    client.getPrivacy().then(
      (loaded) => !cancelled && setSettings(loaded),
      (problem: Error) => !cancelled && setError(problem.message),
    );
    return () => {
      cancelled = true;
    };
  }, [client]);

  async function choose(key: keyof PrivacySettingsDto, value: ContactPolicy) {
    if (!settings || saving) return;
    const before = settings;
    setSettings({ ...settings, [key]: value });
    setSaving(true);
    setError(null);
    try {
      setSettings(await client.savePrivacy({ [key]: value }));
      showNotice('Saved');
    } catch (problem) {
      setSettings(before);
      setError((problem as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      {error && <Alert tone="danger">{error}</Alert>}
      {QUESTIONS.map(({ key, title }) => (
        <section key={key} className="cu-settings-group" role="radiogroup" aria-labelledby={`cu-settings-${key}`}>
          <h2 className="cu-settings-heading cu-settings-heading-row" id={`cu-settings-${key}`}>
            {title}
          </h2>
          {CHOICES.map((choice) => (
            <label key={choice.value} className="cu-settings-choice">
              <input
                type="radio"
                name={key}
                checked={settings?.[key] === choice.value}
                disabled={settings === null}
                onChange={() => void choose(key, choice.value)}
              />
              <span>{choice.label}</span>
            </label>
          ))}
        </section>
      ))}
    </>
  );
}
