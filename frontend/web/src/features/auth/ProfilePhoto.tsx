import { useRef, useState, type ChangeEvent } from 'react';
import { useAuth } from '../../shared/auth/index.ts';
import { deletePhoto, PHOTO_TYPES, photoProblem, uploadPhoto } from '../../shared/photos/index.ts';

/** Upload, change and remove the profile photo. Media keeps the photo, the profile its address. */
export function ProfilePhoto() {
  const { user, profile, apiBaseUrl, authorizedFetch } = useAuth();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  if (!user) return null;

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
        className="cu-auth-button cu-auth-button-secondary"
        disabled={busy}
        onClick={() => input.current?.click()}
      >
        {busy ? 'Saving...' : user.avatarUrl ? 'Change photo' : 'Add a photo'}
      </button>
      {user.avatarUrl && (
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
      {error && (
        <p className="cu-auth-banner cu-auth-banner-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
