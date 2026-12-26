import { useEffect, useState, type FormEvent } from 'react';
import { presentAuthError, useAuth } from '../../shared/auth/index.ts';
import { isFlagOn } from '../../shared/flags/index.ts';
import { passwordProblem, validPhone } from '../../shared/auth/errorMapping.ts';

/** Edits your name, email, phone (and photo address, when photos cannot be uploaded). */
export function ProfileForm() {
  return <AccountForm password={false} />;
}

/** Changes your password, which signs you out everywhere. */
export function PasswordForm() {
  return <AccountForm password />;
}

function AccountForm({ password }: { password: boolean }) {
  const { user, profile, changePassword } = useAuth();
  const [ready, setReady] = useState(password);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    if (password) return undefined;
    let active = true;
    profile().then(() => {
      if (active) setReady(true);
    }).catch(err => {
      if (active) setError(presentAuthError(err, 'Could not load your profile. Reload to retry.').summary);
    });
    return () => { active = false; };
  }, [profile, password]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !ready) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    const field = (name: string) => String(data.get(name) ?? '');
    setError('');
    setSaved(false);
    setBusy(true);
    try {
      if (password) {
        const current = field('currentPassword');
        const next = field('newPassword');
        const problem = passwordProblem(current, next, field('confirm'));
        if (problem) return setError(problem);
        await changePassword(current, next);
        form.reset();
      } else {
        const name = field('name').trim();
        const email = field('email').trim();
        const phone = field('phone').trim();
        if (!name) return setError('Enter your name.');
        if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return setError('Enter a valid email address.');
        if (!validPhone(phone)) return setError('Enter a phone number with 6 to 15 digits.');
        // With photo uploads on there is no address to type; the saved one stays as it is.
        const photoUploads = isFlagOn('FEATURE_PROFILE_PHOTO');
        const avatarUrl = photoUploads ? (user?.avatarUrl ?? null) : field('avatarUrl').trim() || null;
        if (!photoUploads && avatarUrl && !/^https:\/\//i.test(avatarUrl)) return setError('Use an HTTPS avatar URL.');
        await profile({ name, email, phone, avatarUrl });
        setSaved(true);
      }
    } catch (err) {
      setError(presentAuthError(err, password ? 'Could not change your password.' : 'Could not save your profile.').summary);
    } finally {
      setBusy(false);
    }
  }

  if (!user) return null;
  return (
    <section className="cu-profile" aria-label={password ? 'Change password' : 'Edit profile'}>
      {!ready && !error && <p role="status">Loading profile...</p>}
      {ready && !password && (
          <form aria-busy={busy} className="cu-auth-form" onSubmit={submit}>
            <label className="cu-auth-field">Name
              <input className="cu-auth-input" name="name" defaultValue={user.name} autoComplete="name" maxLength={120} required />
            </label>
            <label className="cu-auth-field">Email
              <input className="cu-auth-input" name="email" type="email" autoCapitalize="none" spellCheck={false} defaultValue={user.email} autoComplete="email" maxLength={255} required />
            </label>
            <label className="cu-auth-field">Phone
              <input className="cu-auth-input" name="phone" type="tel" defaultValue={user.phone} autoComplete="tel" maxLength={32} required />
            </label>
            {!isFlagOn('FEATURE_PROFILE_PHOTO') && <label className="cu-auth-field">Avatar URL (optional)
              <input className="cu-auth-input" name="avatarUrl" type="url" autoCapitalize="none" spellCheck={false} defaultValue={user.avatarUrl ?? ''} maxLength={512} />
            </label>}
            <button className="cu-auth-button cu-auth-button-primary" disabled={busy}>Save profile</button>
          </form>
      )}
      {password && (
          <form aria-busy={busy} className="cu-auth-form" onSubmit={submit}>
            <p>Use at least eight characters and one number. You'll need to sign in again.</p>
            {(['currentPassword', 'newPassword', 'confirm'] as const).map((name, index) => (
              <label key={name} className="cu-auth-field">
                {['Current password', 'New password', 'Confirm new password'][index]}
                <input className="cu-auth-input" type="password" name={name} required enterKeyHint={index === 2 ? 'done' : 'next'}
                  autoComplete={index === 0 ? 'current-password' : 'new-password'} />
              </label>
            ))}
            <button className="cu-auth-button cu-auth-button-primary" disabled={busy}>Change password</button>
          </form>
      )}
      {busy && <p role="status">Saving...</p>}
      {saved && <p role="status">Profile saved.</p>}
      {error && <p className="cu-auth-banner cu-auth-banner-error" role="alert">{error}</p>}
    </section>
  );
}
