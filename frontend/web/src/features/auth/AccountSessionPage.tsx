import { useId, useState } from 'react';
import { presentAuthError, useAuth } from '../../shared/auth/index.ts';
import { isFlagOn } from '../../shared/flags/index.ts';
import { UserAvatar } from '../../shared/photos/index.ts';
import { ProfileForms } from './ProfileForms.tsx';
import { ProfilePhoto } from './ProfilePhoto.tsx';
import './auth.css';

export interface AccountSessionPageProps {
  /** Invoked after signing out so host routing can send the user back to {@code /login}. */
  onSignedOut?: () => void;
}

/**
 * Authenticated session summary view displaying the signed-in user's non-secret identity,
 * manual refresh-token rotation check, and sign-out action ({@code POST /api/v1/auth/logout}).
 */
export function AccountSessionPage({ onSignedOut }: AccountSessionPageProps) {
  const { user, session, logout, refreshSession } = useAuth();
  const baseId = useId();
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isBusy, setIsBusy] = useState(false);

  if (!user || !session) {
    return null;
  }

  async function handleRefresh() {
    setErrorMessage(null);
    setStatusMessage(null);
    setIsBusy(true);
    try {
      const next = await refreshSession();
      setStatusMessage(
        `Session refreshed; access token valid until ${new Date(next.expiresAtMs).toISOString()}.`,
      );
    } catch (err) {
      setErrorMessage(presentAuthError(err, 'Unable to refresh session.').summary);
    } finally {
      setIsBusy(false);
    }
  }

  async function handleLogout() {
    setErrorMessage(null);
    setStatusMessage(null);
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
          <UserAvatar id={user.id} name={user.name} size={96} />
          {isFlagOn('FEATURE_PROFILE_PHOTO') && <ProfilePhoto />}
          <h1 id={`${baseId}-title`} className="cu-auth-title">
            Signed in as {user.name}
          </h1>
          <p className="cu-auth-subtitle">Active CircleUp session authenticated via APISIX gateway.</p>
        </header>

        {statusMessage && (
          <div className="cu-auth-banner cu-auth-banner-info" role="status" style={{ marginBottom: 14 }}>
            {statusMessage}
          </div>
        )}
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
          <dt>Region</dt>
          <dd>{user.region}</dd>
          <dt>Organization</dt>
          <dd>{user.orgId ?? 'None'}</dd>
          <dt>Role</dt>
          <dd>{user.role}</dd>
          <dt>Status</dt>
          <dd>{user.status}</dd>
          <dt>Expires</dt>
          <dd>{new Date(session.expiresAtMs).toISOString()}</dd>
        </dl>

        <ProfileForms key={user.id} />
        <div className="cu-auth-actions">
          <button
            type="button"
            className="cu-auth-button cu-auth-button-secondary"
            disabled={isBusy}
            onClick={handleRefresh}
          >
            {isBusy ? 'Working...' : 'Refresh session'}
          </button>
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

