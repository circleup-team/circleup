import { useMemo, useState } from 'react';
import { Alert, Spinner } from '../../components/ui/index.ts';
import { useAuth } from '../../shared/auth/index.ts';
import { isFlagOn } from '../../shared/flags/index.ts';
import { messageSound, usePreference } from '../../shared/preferences/index.ts';
import { RingAlertsSettings } from '../calls/RingAlertsPrompt.tsx';
import { createGroupsClient } from '../groups/groupsClient.ts';
import { useGroupSettings } from '../groups/useGroupSettings.ts';
import { playMessageSound } from '../groups/useMessageSound.ts';
import { formatApiErrorMessage } from '../groups/validation.ts';
import { Switch } from './Switch.tsx';
import { useAllGroups } from './useAllGroups.ts';

export function NotificationSettings() {
  const sound = usePreference(messageSound);
  return (
    <>
      <section className="cu-settings-group">
        <Switch
          label="Message sounds"
          hint="A short sound for new messages in groups that are not muted"
          on={sound === 'on'}
          onChange={(on) => {
            messageSound.set(on ? 'on' : 'off');
            if (on) playMessageSound();
          }}
        />
      </section>
      <RingAlertsSettings />
      {isFlagOn('FEATURE_GROUP_MUTE_ARCHIVE') && <GroupMuteSettings />}
    </>
  );
}

function GroupMuteSettings() {
  const { authorizedFetch, apiBaseUrl } = useAuth();
  const client = useMemo(() => createGroupsClient(authorizedFetch, apiBaseUrl), [authorizedFetch, apiBaseUrl]);
  const { groups, error: loadError } = useAllGroups(client);
  const { settings, change } = useGroupSettings(client);
  const [error, setError] = useState<string | null>(null);
  const problem = error ?? loadError;
  return (
    <section className="cu-settings-group" aria-label="Notifications of each group">
      <h2 className="cu-settings-heading cu-settings-heading-row">Groups</h2>
      {problem && <Alert tone="danger">{problem}</Alert>}
      {!groups && !loadError && <Spinner size="sm" label="Loading groups..." />}
      {groups?.length === 0 && <p className="cu-settings-note">You are not in a group yet.</p>}
      {groups?.map((group) => {
        const muted = settings.get(group.id)?.muted ?? false;
        return (
          <Switch
            key={group.id}
            label={group.name}
            hint={muted ? 'Muted' : undefined}
            on={!muted}
            onChange={(on) => {
              setError(null);
              change(group.id, { muted: !on }).catch((err) =>
                setError(formatApiErrorMessage(err, 'Could not change this group.')),
              );
            }}
          />
        );
      })}
    </section>
  );
}
