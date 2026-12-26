import { useEffect, useMemo, useState } from 'react';
import { Alert } from '../../components/ui/index.ts';
import { useAuth } from '../../shared/auth/index.ts';
import { createPrivacyClient, type LastSeenAudience } from './privacyClient.ts';

const CHOICES: { value: LastSeenAudience; label: string; hint: string }[] = [
  { value: 'EVERYONE', label: 'Everyone', hint: 'People who share a group with you' },
  { value: 'NOBODY', label: 'Nobody', hint: 'Others see "last seen hidden", also while you are online' },
];

export function LastSeenSetting() {
  const { authorizedFetch } = useAuth();
  const client = useMemo(() => createPrivacyClient(authorizedFetch), [authorizedFetch]);
  const [value, setValue] = useState<LastSeenAudience | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let stopped = false;
    client.getLastSeen().then(
      (loaded) => !stopped && setValue(loaded),
      (problem: Error) => !stopped && setError(problem.message),
    );
    return () => {
      stopped = true;
    };
  }, [client]);

  const choose = async (next: LastSeenAudience) => {
    const before = value;
    setValue(next);
    setSaving(true);
    setError(null);
    try {
      await client.setLastSeen(next);
    } catch (problem) {
      setValue(before);
      setError((problem as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="cu-settings-group" role="radiogroup" aria-labelledby="cu-settings-last-seen">
      <h2 className="cu-settings-heading cu-settings-heading-row" id="cu-settings-last-seen">
        Who can see my last seen
      </h2>
      {error && <Alert tone="danger">{error}</Alert>}
      {CHOICES.map((choice) => (
        <label key={choice.value} className="cu-settings-choice">
          <input
            type="radio"
            name="last-seen"
            checked={value === choice.value}
            disabled={value === null || saving}
            onChange={() => void choose(choice.value)}
          />
          <span>
            {choice.label}
            <small>{choice.hint}</small>
          </span>
        </label>
      ))}
    </section>
  );
}
