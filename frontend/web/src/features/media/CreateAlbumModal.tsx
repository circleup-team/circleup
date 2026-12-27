import { useMemo, useState, type FormEvent } from 'react';
import { Alert, Button, Input, Modal, useToast } from '../../components/ui/index.ts';
import { useAuth } from '../../shared/auth/index.ts';
import {
  ALBUM_DESCRIPTION_MAX_LENGTH,
  ALBUM_NAME_MAX_LENGTH,
  validateAlbumDraft,
} from './albumValidation.ts';
import { createMediaClient } from './mediaClient.ts';
import type { AlbumDto } from './types.ts';
import './media.css';

export interface CreateAlbumModalProps {
  open: boolean;
  groupId: string;
  onClose: () => void;
  onCreated?: (album: AlbumDto) => void;
}

export function CreateAlbumModal({ open, groupId, onClose, onCreated }: CreateAlbumModalProps) {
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

    const result = validateAlbumDraft({ name, description });
    if (!result.ok) {
      setError(result.error);
      return;
    }

    setError(null);
    setCreating(true);
    try {
      const created = await client.createAlbum(groupId, result.payload);
      reset();
      onClose();
      showToast({ tone: 'success', title: 'Album created', message: created.name });
      onCreated?.(created);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create album.');
    } finally {
      setCreating(false);
    }
  }

  return (
    <Modal open={open} title="Create Album" onClose={handleClose}>
      <form className="media-form" onSubmit={handleSubmit} noValidate>
        {error ? (
          <Alert tone="danger" title="Could not create album">
            {error}
          </Alert>
        ) : null}
        <Input
          label="Album name"
          value={name}
          maxLength={ALBUM_NAME_MAX_LENGTH}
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
          maxLength={ALBUM_DESCRIPTION_MAX_LENGTH}
          disabled={creating}
          onChange={(event) => {
            setDescription(event.target.value);
            if (error) setError(null);
          }}
        />
        <Button type="submit" loading={creating} disabled={creating}>
          {creating ? 'Creating...' : 'Create album'}
        </Button>
      </form>
    </Modal>
  );
}
