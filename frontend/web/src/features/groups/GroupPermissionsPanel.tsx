import { useRef, useState } from 'react';
import { Alert, useToast } from '../../components/ui/index.ts';
import { Switch } from '../settings/Switch.tsx';
import { SLOW_MODE_OPTIONS } from './groupPermissions.ts';
import type { GroupsClient } from './groupsClient.ts';
import type { GroupPermissionsDto, UpdateGroupPermissionsRequest } from './types.ts';
import { formatApiErrorMessage } from './validation.ts';
import '../settings/settings.css';
import './groups.css';

export interface GroupPermissionsPanelProps {
  client: Pick<GroupsClient, 'updateGroupPermissions'>;
  groupId: string;
  permissions: GroupPermissionsDto;
  /** Only the owner may change them; the others read them. */
  canEdit: boolean;
  onSaved: (permissions: GroupPermissionsDto) => void;
}

type ModeKey = 'sendMessagesMode' | 'editInfoMode' | 'inviteMembersMode';
type FlagKey = 'allowMemberMedia' | 'allowMemberFiles' | 'allowMemberVoice' | 'allowMemberPolls' | 'allowMemberPins';

const MEMBER_RULES: readonly { key: ModeKey | FlagKey; label: string; hint: string }[] = [
  { key: 'sendMessagesMode', label: 'Send messages', hint: 'Off: members can read the chat but not write in it.' },
  { key: 'allowMemberMedia', label: 'Send photos and videos', hint: 'Share photos and videos in the chat.' },
  { key: 'allowMemberFiles', label: 'Send files', hint: 'Share documents in the chat.' },
  { key: 'allowMemberVoice', label: 'Send voice messages', hint: 'Record and send voice messages.' },
  { key: 'allowMemberPolls', label: 'Create polls', hint: 'Start polls and checklists in the chat.' },
  { key: 'allowMemberPins', label: 'Pin messages', hint: 'Pin messages at the top of the chat, and unpin them.' },
  { key: 'editInfoMode', label: 'Edit group info', hint: 'Change the name, description and photo.' },
  { key: 'inviteMembersMode', label: 'Add and invite members', hint: 'Create invites and share invite links.' },
];

/** The changed setting may be far below the message about it. */
const showError = (message: HTMLDivElement | null) => message?.scrollIntoView({ block: 'center' });

const isMode = (key: ModeKey | FlagKey): key is ModeKey => key.endsWith('Mode');

/** What members of a group may do. Every change is saved at once. */
export function GroupPermissionsPanel({ client, groupId, permissions, canEdit, onSaved }: GroupPermissionsPanelProps) {
  const { showNotice } = useToast();
  const [values, setValues] = useState(permissions);
  const [error, setError] = useState<string | null>(null);
  const saved = useRef(permissions);
  // One at a time: the server writes the whole row, so two at once could undo each other.
  const queue = useRef<Promise<void>>(Promise.resolve());

  function change(update: UpdateGroupPermissionsRequest) {
    setError(null);
    setValues((before) => ({ ...before, ...update }));
    queue.current = queue.current.then(async () => {
      try {
        saved.current = await client.updateGroupPermissions(groupId, update);
        onSaved(saved.current);
        showNotice('Saved');
      } catch (err) {
        const keys = Object.keys(update) as (keyof UpdateGroupPermissionsRequest)[];
        const undo = Object.fromEntries(keys.map((key) => [key, saved.current[key]]));
        setValues((before) => ({ ...before, ...undo }));
        setError(formatApiErrorMessage(err, 'Could not save this setting.'));
      }
    });
  }

  const shown = canEdit ? values : permissions;
  const allowed = (key: ModeKey | FlagKey) => (isMode(key) ? shown[key] === 'EVERYONE' : shown[key]);
  // Without writing in the chat there is nothing else a member could send.
  const membersMay = (key: ModeKey | FlagKey) => allowed(key) && (isMode(key) || shown.sendMessagesMode === 'EVERYONE');
  const slowMode = SLOW_MODE_OPTIONS.find((option) => option.value === shown.slowModeSeconds);

  return (
    <div className="cu-settings-page">
      {error && (
        <div ref={showError}>
          <Alert tone="danger" title="Not saved">
            {error}
          </Alert>
        </div>
      )}

      <section className="cu-settings-group" aria-labelledby="cu-perm-members">
        <h2 id="cu-perm-members" className="cu-settings-heading cu-settings-heading-row">
          What members can do
        </h2>
        {MEMBER_RULES.map(({ key, label, hint }) =>
          canEdit ? (
            <Switch
              key={key}
              label={label}
              hint={hint}
              on={allowed(key)}
              onChange={(on) => change({ [key]: isMode(key) ? (on ? 'EVERYONE' : 'OWNER_ONLY') : on })}
            />
          ) : (
            <ReadOnlyRow key={key} label={label} value={membersMay(key) ? 'Everyone' : 'Only the owner'} />
          ),
        )}
        {canEdit && shown.sendMessagesMode === 'OWNER_ONLY' && (
          <p className="cu-settings-note">
            Only the owner can write in the chat now, so the other chat permissions are off for members too.
          </p>
        )}
      </section>

      <section className="cu-settings-group" aria-labelledby="cu-perm-joining">
        <h2 id="cu-perm-joining" className="cu-settings-heading cu-settings-heading-row">
          Joining
        </h2>
        {canEdit ? (
          <Switch
            label="Approve new members"
            hint="People who open an invite link wait until you accept them."
            on={shown.approveNewMembers}
            onChange={(on) => change({ approveNewMembers: on })}
          />
        ) : (
          <ReadOnlyRow label="Approve new members" value={shown.approveNewMembers ? 'On' : 'Off'} />
        )}
      </section>

      <section className="cu-settings-group" aria-labelledby="cu-perm-slow">
        <h2 id="cu-perm-slow" className="cu-settings-heading cu-settings-heading-row">
          Slow mode
        </h2>
        {canEdit ? (
          <div role="radiogroup" aria-labelledby="cu-perm-slow">
            {SLOW_MODE_OPTIONS.map((option) => (
              <label key={option.value} className="cu-settings-choice">
                <input
                  type="radio"
                  name="slow-mode"
                  checked={shown.slowModeSeconds === option.value}
                  onChange={() => change({ slowModeSeconds: option.value })}
                />
                <span>{option.longLabel}</span>
              </label>
            ))}
          </div>
        ) : (
          <ReadOnlyRow label="Time between messages" value={slowMode?.longLabel ?? `${shown.slowModeSeconds} seconds`} />
        )}
        <p className="cu-settings-note">
          How long members wait between messages. Up to 10 messages written meanwhile are sent one by one.
        </p>
      </section>
    </div>
  );
}

function ReadOnlyRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="cu-settings-choice">
      <span>{label}</span>
      <span className="cu-group-setting-value">{value}</span>
    </div>
  );
}
