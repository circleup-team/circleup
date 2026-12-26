import { useId, useState } from 'react';
import { presentAuthError, useAuth } from '../../shared/auth/index.ts';
import { ProfileForm } from './ProfileForms.tsx';
import { ProfilePhoto } from './ProfilePhoto.tsx';
import './auth.css';

export interface AccountSessionPageProps {
  /** Invoked after signing out so host routing can send the user back to {@code /login}. */
  onSignedOut?: () => void;
}

/** Who is signed in, and sign out: the account page of the stand-alone {@link AuthFeatureRouter}. */
export function AccountSessionPage({ onSignedOut }: AccountSessionPageProps) {
  const { user, logout } = useAuth();
  const baseId = useId();
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isBusy, setIsBusy] = useState(false);

  if (!user) {
    return null;
  }

  async function handleLogout() {
    setErrorMessage(null);
    setIsBusy(true);
    try {
      await logout();
      onSignedOut?.();
    } catch (err) {
      setErrorMessage(presentAuthError(err, 'Unable to sign out cleanly.').summary);
    } finally {
      setIsBusy(false);
    }
  }

  return (
    <main className="cu-auth-page">
      <section className="cu-auth-card" aria-labelledby={`${baseId}-title`}>
        <header className="cu-auth-header cu-account-header">
          <ProfilePhoto />
          <h1 id={`${baseId}-title`} className="cu-auth-title">
            Signed in as {user.name}
          </h1>
        </header>

        {errorMessage && (
          <div className="cu-auth-banner cu-auth-banner-error" role="alert" style={{ marginBottom: 14 }}>
            {errorMessage}
          </div>
        )}

        <dl className="cu-auth-dl">
          <dt>Name</dt>
          <dd>{user.name}</dd>
          <dt>Email</dt>
          <dd>{user.email}</dd>
          <dt>Phone</dt>
          <dd>{user.phone}</dd>
        </dl>

        <ProfileForm key={user.id} />
        <div className="cu-auth-actions">
          <button
            type="button"
            className="cu-auth-button cu-auth-button-primary"
            disabled={isBusy}
            onClick={handleLogout}
          >
            Sign out
          </button>
        </div>
      </section>
    </main>
  );
}

