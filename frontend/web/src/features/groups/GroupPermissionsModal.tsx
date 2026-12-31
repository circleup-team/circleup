import { useState, type FormEvent } from 'react';
import { Alert, Button, Icon, Modal } from '../../components/ui/index.ts';
import { defaultGroupPermissions, SLOW_MODE_OPTIONS } from './groupPermissions.ts';
import type { GroupsClient } from './groupsClient.ts';
import type { GroupAccessMode, GroupPermissionsDto, SlowModeSeconds } from './types.ts';
import { formatApiErrorMessage } from './validation.ts';
import './groups.css';

export interface GroupPermissionsModalProps {
  open: boolean;
  onClose: () => void;
  client: GroupsClient;
  groupId: string;
  initialPermissions?: GroupPermissionsDto;
  onSaved: (permissions: GroupPermissionsDto) => void;
}

const ACCESS_CHOICES: readonly { value: GroupAccessMode; label: string }[] = [
  { value: 'OWNER_ONLY', label: 'Owner only' },
  { value: 'EVERYONE', label: 'Everyone' },
];

function GroupPermissionsModalBody({
  onClose,
  client,
  groupId,
  initialPermissions,
  onSaved,
}: Omit<GroupPermissionsModalProps, 'open'>) {
  const [draft, setDraft] = useState<GroupPermissionsDto>(() =>
    initialPermissions ?? defaultGroupPermissions(groupId),
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setSaving(true);
    try {
      const updated = await client.updateGroupPermissions(groupId, {
        sendMessagesMode: draft.sendMessagesMode,
        editInfoMode: draft.editInfoMode,
        inviteMembersMode: draft.inviteMembersMode,
        approveNewMembers: draft.approveNewMembers,
        allowMemberMedia: draft.allowMemberMedia,
        allowMemberFiles: draft.allowMemberFiles,
        allowMemberVoice: draft.allowMemberVoice,
        allowMemberPolls: draft.allowMemberPolls,
        slowModeSeconds: draft.slowModeSeconds,
      });
      onSaved(updated);
      onClose();
    } catch (err) {
      setError(formatApiErrorMessage(err, 'Unable to update group permissions.'));
    } finally {
      setSaving(false);
    }
  }

  const updateField = <K extends keyof GroupPermissionsDto>(key: K, value: GroupPermissionsDto[K]) => {
    setDraft((prev) => ({ ...prev, [key]: value }));
  };

  return (
    <Modal
      open
      onClose={onClose}
      title="Group permissions"
      subtitle="Only the group owner can view and change these group rules."
      size="lg"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button type="submit" form="cu-group-permissions-form" loading={saving}>
            Save permissions
          </Button>
        </>
      }
    >
      <form id="cu-group-permissions-form" className="cu-perm-form" onSubmit={handleSubmit}>
        {error && (
          <Alert tone="danger" title="Could not save permissions">
            {error}
          </Alert>
        )}

        <div className="cu-perm-section">
          <div className="cu-perm-row">
            <div className="cu-perm-copy">
              <strong>Send messages</strong>
              <small>When set to Owner only, members can read messages but cannot send in chat.</small>
            </div>
            <div className="cu-perm-segment" role="group" aria-label="Send messages">
              {ACCESS_CHOICES.map((choice) => (
                <button
                  key={choice.value}
                  type="button"
                  className={draft.sendMessagesMode === choice.value ? 'cu-perm-pill active' : 'cu-perm-pill'}
                  aria-pressed={draft.sendMessagesMode === choice.value}
                  disabled={saving}
                  onClick={() => updateField('sendMessagesMode', choice.value)}
                >
                  {choice.label}
                </button>
              ))}
            </div>
          </div>

          <div className="cu-perm-row">
            <div className="cu-perm-copy">
              <strong>Edit group info &amp; photo</strong>
              <small>Controls who can change the group name, description, and profile photo.</small>
            </div>
            <div className="cu-perm-segment" role="group" aria-label="Edit group info and photo">
              {ACCESS_CHOICES.map((choice) => (
                <button
                  key={choice.value}
                  type="button"
                  className={draft.editInfoMode === choice.value ? 'cu-perm-pill active' : 'cu-perm-pill'}
                  aria-pressed={draft.editInfoMode === choice.value}
                  disabled={saving}
                  onClick={() => updateField('editInfoMode', choice.value)}
                >
                  {choice.label}
                </button>
              ))}
            </div>
          </div>

          <div className="cu-perm-row">
            <div className="cu-perm-copy">
              <strong>Add &amp; invite members</strong>
              <small>Controls who can create invites and share invite links.</small>
            </div>
            <div className="cu-perm-segment" role="group" aria-label="Add and invite members">
              {ACCESS_CHOICES.map((choice) => (
                <button
                  key={choice.value}
                  type="button"
                  className={draft.inviteMembersMode === choice.value ? 'cu-perm-pill active' : 'cu-perm-pill'}
                  aria-pressed={draft.inviteMembersMode === choice.value}
                  disabled={saving}
                  onClick={() => updateField('inviteMembersMode', choice.value)}
                >
                  {choice.label}
                </button>
              ))}
            </div>
          </div>

          <label className="cu-perm-toggle-row">
            <div className="cu-perm-copy">
              <strong>Approve new members</strong>
              <small>Require owner approval before users joining via invite enter the group.</small>
            </div>
            <input
              type="checkbox"
              checked={draft.approveNewMembers}
              disabled={saving}
              onChange={(event) => updateField('approveNewMembers', event.target.checked)}
            />
          </label>
        </div>

        <div className="cu-perm-section">
          <div className="cu-perm-section-head">
            <Icon name="chat" size={16} />
            <span>Allowed content when members can chat</span>
          </div>
          {draft.sendMessagesMode === 'OWNER_ONLY' && (
            <p className="cu-perm-hint">
              Member chat is currently locked to Owner only; these rules apply whenever Everyone chat is enabled.
            </p>
          )}
          <div className="cu-perm-check-grid">
            <label className="cu-perm-check">
              <input
                type="checkbox"
                checked={draft.allowMemberMedia}
                disabled={saving}
                onChange={(event) => updateField('allowMemberMedia', event.target.checked)}
              />
              <span>Photos &amp; videos</span>
            </label>
            <label className="cu-perm-check">
              <input
                type="checkbox"
                checked={draft.allowMemberFiles}
                disabled={saving}
                onChange={(event) => updateField('allowMemberFiles', event.target.checked)}
              />
              <span>Files &amp; documents</span>
            </label>
            <label className="cu-perm-check">
              <input
                type="checkbox"
                checked={draft.allowMemberVoice}
                disabled={saving}
                onChange={(event) => updateField('allowMemberVoice', event.target.checked)}
              />
              <span>Voice messages</span>
            </label>
            <label className="cu-perm-check">
              <input
                type="checkbox"
                checked={draft.allowMemberPolls}
                disabled={saving}
                onChange={(event) => updateField('allowMemberPolls', event.target.checked)}
              />
              <span>Polls</span>
            </label>
          </div>
        </div>

        <div className="cu-perm-section">
          <div className="cu-perm-copy">
            <strong>Slow mode timer</strong>
            <small>
              Members stack up to 10 queued messages during cooldown, releasing one by one as the timer expires.
            </small>
          </div>
          <div className="cu-perm-pills" role="group" aria-label="Slow mode timer">
            {SLOW_MODE_OPTIONS.map((option) => (
              <button
                key={option.value}
                type="button"
                className={draft.slowModeSeconds === option.value ? 'cu-perm-pill active' : 'cu-perm-pill'}
                aria-pressed={draft.slowModeSeconds === option.value}
                disabled={saving}
                onClick={() => updateField('slowModeSeconds', option.value as SlowModeSeconds)}
              >
                {option.label}
              </button>
            ))}
          </div>
        </div>
      </form>
    </Modal>
  );
}

export function GroupPermissionsModal({
  open,
  onClose,
  client,
  groupId,
  initialPermissions,
  onSaved,
}: GroupPermissionsModalProps) {
  if (!open) {
    return null;
  }

  return (
    <GroupPermissionsModalBody
      key={`${groupId}:${initialPermissions ? JSON.stringify(initialPermissions) : 'default'}`}
      onClose={onClose}
      client={client}
      groupId={groupId}
      initialPermissions={initialPermissions}
      onSaved={onSaved}
    />
  );
}
