import { useRef, useState, type ChangeEvent } from 'react';
import { useAuth } from '../../shared/auth/index.ts';
import { Icon } from '../../components/ui/index.ts';
import { isFlagOn } from '../../shared/flags/index.ts';
import { deletePhoto, PHOTO_TYPES, photoProblem, uploadPhoto, UserAvatar } from '../../shared/photos/index.ts';

/**
 * Your photo, large; a tap on it chooses another. Media keeps the photo, the profile its address.
 * {@code removable} adds a button that takes it away.
 */
export function ProfilePhoto({ removable = false }: { removable?: boolean }) {
  const { user, profile, apiBaseUrl, authorizedFetch } = useAuth();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  if (!user) return null;
  if (!isFlagOn('FEATURE_PROFILE_PHOTO')) return <UserAvatar id={user.id} name={user.name} size={112} />;

  async function change(work: () => Promise<void>) {
    setError('');
    setBusy(true);
    try {
      await work();
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : 'Could not change your photo.');
    } finally {
      setBusy(false);
    }
  }

  /** Keeps the rest of the profile as it is on the server now. */
  async function saveAddress(avatarUrl: string | null) {
    const { name, email, phone } = await profile();
    await profile({ name, email, phone, avatarUrl });
  }

  function choose(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    const problem = photoProblem(file);
    if (problem) return setError(problem);
    void change(async () => saveAddress(await uploadPhoto(file, apiBaseUrl, authorizedFetch)));
  }

  return (
    <div className="cu-profile-photo">
      <input
        ref={input}
        type="file"
        accept={PHOTO_TYPES.join(',')}
        hidden
        aria-label="Profile photo"
        onChange={choose}
      />
      <button
        type="button"
        className="cu-profile-photo-button"
        aria-label={user.avatarUrl ? 'Change photo' : 'Add a photo'}
        aria-busy={busy}
        disabled={busy}
        onClick={() => input.current?.click()}
      >
        <UserAvatar id={user.id} name={user.name} size={112} />
        <span className="cu-profile-photo-badge" aria-hidden="true">
          <Icon name="camera" size={18} />
        </span>
      </button>
      {removable && user.avatarUrl && (
        <button
          type="button"
          className="cu-auth-button cu-auth-button-secondary"
          disabled={busy}
          onClick={() =>
            void change(async () => {
              await saveAddress(null);
              await deletePhoto(authorizedFetch);
            })
          }
        >
          Remove photo
        </button>
      )}
      {busy && <p role="status">Saving...</p>}
      {error && (
        <p className="cu-auth-banner cu-auth-banner-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
