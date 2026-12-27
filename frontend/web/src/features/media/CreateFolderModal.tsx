import { useMemo, useState, type FormEvent } from 'react';
import { Alert, Button, Input, Modal, useToast } from '../../components/ui/index.ts';
import { useAuth } from '../../shared/auth/index.ts';
import {
  FOLDER_DESCRIPTION_MAX_LENGTH,
  FOLDER_NAME_MAX_LENGTH,
  validateFolderDraft,
} from './folderValidation.ts';
import { createMediaClient } from './mediaClient.ts';
import type { AlbumDto } from './types.ts';
import './media.css';

export interface CreateFolderModalProps {
  open: boolean;
  groupId: string;
  onClose: () => void;
  onCreated?: (folder: AlbumDto) => void;
}

export function CreateFolderModal({ open, groupId, onClose, onCreated }: CreateFolderModalProps) {
  const { authorizedFetch, apiBaseUrl } = useAuth();
  const { showToast } = useToast();
  const client = useMemo(
    () => createMediaClient(authorizedFetch, apiBaseUrl),
    [authorizedFetch, apiBaseUrl],
  );

  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  function reset() {
    setName('');
    setDescription('');
    setError(null);
  }

  function handleClose() {
    if (creating) return;
    reset();
    onClose();
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (creating) return;

    const result = validateFolderDraft({ name, description });
    if (!result.ok) {
      setError(result.error);
      return;
    }

    setError(null);
    setCreating(true);
    try {
      const created = await client.createFolder(groupId, result.payload);
      reset();
      onClose();
      showToast({ tone: 'success', title: 'Folder created', message: created.name });
      onCreated?.(created);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create folder.');
    } finally {
      setCreating(false);
    }
  }

  return (
    <Modal open={open} title="Create Folder" onClose={handleClose}>
      <form className="media-form" onSubmit={handleSubmit} noValidate>
        {error ? (
          <Alert tone="danger" title="Could not create folder">
            {error}
          </Alert>
        ) : null}
        <Input
          label="Folder name"
          value={name}
          maxLength={FOLDER_NAME_MAX_LENGTH}
          disabled={creating}
          required
          onChange={(event) => {
            setName(event.target.value);
            if (error) setError(null);
          }}
        />
        <Input
          label="Description (optional)"
          value={description}
          maxLength={FOLDER_DESCRIPTION_MAX_LENGTH}
          disabled={creating}
          onChange={(event) => {
            setDescription(event.target.value);
            if (error) setError(null);
          }}
        />
        <Button type="submit" loading={creating} disabled={creating}>
          {creating ? 'Creating...' : 'Create folder'}
        </Button>
      </form>
    </Modal>
  );
}
