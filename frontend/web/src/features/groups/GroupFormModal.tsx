import { useId, useState, type FormEvent } from 'react';
import { Alert, Button, Input, Modal, useToast } from '../../components/ui/index.ts';
import type { GroupDto } from './types.ts';
import type { GroupsClient } from './groupsClient.ts';
import { formatApiErrorMessage, validateGroupForm, type GroupFormField } from './validation.ts';
import './groups.css';

export interface GroupFormModalProps {
  open: boolean;
  onClose: () => void;
  client: GroupsClient;
  mode: 'create' | 'edit';
  initialGroup?: GroupDto;
  onSaved: (group: GroupDto) => void;
}

interface GroupFormInnerProps {
  onClose: () => void;
  client: GroupsClient;
  mode: 'create' | 'edit';
  initialGroup?: GroupDto;
  onSaved: (group: GroupDto) => void;
}

function GroupFormModalBody({
  onClose,
  client,
  mode,
  initialGroup,
  onSaved,
}: GroupFormInnerProps) {
  const descriptionId = useId();
  const { showToast } = useToast();
  const [name, setName] = useState(() => (mode === 'edit' && initialGroup ? initialGroup.name : ''));
  const [description, setDescription] = useState(() =>
    mode === 'edit' && initialGroup?.description ? initialGroup.description : '',
  );
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<GroupFormField, string>>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setSubmitError(null);

    const validation = validateGroupForm({ name, description });
    if (!validation.isValid) {
      setFieldErrors(validation.fieldErrors);
      return;
    }

    setFieldErrors({});
    setSubmitting(true);
    try {
      const saved =
        mode === 'edit' && initialGroup
          ? await client.updateGroup(initialGroup.id, { name, description })
          : await client.createGroup({ name, description });
      showToast({
        tone: 'success',
        title: mode === 'edit' ? 'Group updated' : 'Group created',
        message: `"${saved.name}" is ready.`,
      });
      onSaved(saved);
      onClose();
    } catch (err) {
      setSubmitError(formatApiErrorMessage(err, 'Unable to save group.'));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={mode === 'edit' ? 'Edit group' : 'Create a new group'}
      subtitle={
        mode === 'edit'
          ? 'Update the group name or description.'
          : 'You will automatically become the group owner.'
      }
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={submitting}>
            Cancel
          </Button>
          <Button type="submit" form="cu-group-form" loading={submitting}>
            {mode === 'edit' ? 'Save changes' : 'Create group'}
          </Button>
        </>
      }
    >
      <form id="cu-group-form" className="cu-groups-form" onSubmit={handleSubmit} noValidate>
        {submitError && (
          <Alert tone="danger" title="Could not save group">
            {submitError}
          </Alert>
        )}

        <Input
          label="Group name"
          placeholder="Weekend Hikers"
          maxLength={120}
          required
          value={name}
          error={fieldErrors.name}
          onChange={(e) => setName(e.target.value)}
        />

        <div className="cu-field">
          <label className="cu-field-label" htmlFor={descriptionId}>
            Description
          </label>
          <textarea
            id={descriptionId}
            className="cu-groups-textarea"
            placeholder="Share plans, photos, calls, and expenses..."
            maxLength={2000}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
          {fieldErrors.description && (
            <span className="cu-field-error" role="alert">
              {fieldErrors.description}
            </span>
          )}
        </div>
      </form>
    </Modal>
  );
}

export function GroupFormModal({
  open,
  onClose,
  client,
  mode,
  initialGroup,
  onSaved,
}: GroupFormModalProps) {
  if (!open) {
    return null;
  }
  const resetKey = `${mode}-${initialGroup?.id ?? 'new'}-${initialGroup?.updatedAt ?? ''}`;
  return (
    <GroupFormModalBody
      key={resetKey}
      onClose={onClose}
      client={client}
      mode={mode}
      initialGroup={initialGroup}
      onSaved={onSaved}
    />
  );
}
