import { useFormFeedback } from './useFormFeedback.ts';
import { GoogleSignInButton } from './GoogleSignInButton.tsx';
import { GoogleCompleteProfile } from './GoogleCompleteProfile.tsx';
import { RouterContext } from '../../app/routerContext.ts';
import { useContext, useId, useRef, useState, type FormEvent } from 'react';
import {
  presentAuthError,
  useAuth,
  validateLoginInput,
  type AuthSession,
  type GoogleProfileRequired,
  type LoginFieldName,
} from '../../shared/auth/index.ts';
import './auth.css';

export interface LoginPageProps {
  /** Invoked after successful authentication so router can navigate cleanly. */
  onSuccess?: (session: AuthSession) => void;
  /** Invoked when user clicks Create account. */
  onNavigateRegister?: () => void;
  /** Optional notice shown above form (e.g. after sign-out or expired session). */
  notice?: string;
  admin?: boolean;
}

/**
 * Login page authenticating email and password via {@code POST /api/v1/auth/login}.
 */
export function LoginPage({ onSuccess, onNavigateRegister, notice, admin = false }: LoginPageProps) {
  const { login, googleSignIn, takeDestination, isAdmin, isAuthenticated, isInitializing, logout } = useAuth();
  const router = useContext(RouterContext);
  const submitting = useRef(false);
  const baseId = useId();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<LoginFieldName, string>>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const form = useFormFeedback(fieldErrors, submitError);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [googlePending, setGooglePending] = useState<GoogleProfileRequired | null>(null);

  function finishGoogle(session: AuthSession) {
    const destination = takeDestination();
    if (router && destination && destination !== '/account' && destination !== '/login' && destination !== '/register') {
      router.navigate(destination, { replace: true });
    } else {
      onSuccess?.(session);
    }
  }

  async function handleGoogleCredential(credential: string) {
    if (submitting.current) return;
    submitting.current = true;
    setIsSubmitting(true);
    setSubmitError(null);
    try {
      const result = await googleSignIn(credential);
      if (result.kind === 'session') finishGoogle(result.session);
      else setGooglePending(result);
    } catch (err) {
      setSubmitError(presentAuthError(err, 'Google sign-in failed. Please try again.').summary);
    } finally {
      submitting.current = false;
      setIsSubmitting(false);
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current) return;
    setSubmitError(null);

    const validation = validateLoginInput({ email, password });
    if (!validation.isValid) {
      setFieldErrors(validation.fieldErrors);
      return;
    }

    setFieldErrors({});
    submitting.current = true;
    setIsSubmitting(true);
    try {
      const session = await login({ email: email.trim(), password });
      const destination = takeDestination();
      if (admin && (session.user.role !== 'ADMIN' || session.user.status !== 'ACTIVE')) return;
      if (
        router &&
        destination &&
        destination !== '/account' &&
        destination !== '/login' &&
        destination !== '/register' &&
        (!admin || destination.startsWith('/admin/'))
      ) {
        router.navigate(destination, { replace: true });
      } else {
        onSuccess?.(session);
      }
    } catch (err) {
      const presented = presentAuthError(err, 'Unable to sign in. Check your credentials and try again.');
      setSubmitError(presented.summary);
      if (presented.fieldErrors.email || presented.fieldErrors.password) {
        setFieldErrors({
          email: presented.fieldErrors.email,
          password: presented.fieldErrors.password,
        });
      }
    } finally {
      submitting.current = false;
      setIsSubmitting(false);
    }
  }

  if (admin && isInitializing) return <p role="status">Restoring session…</p>;
  if (admin && isAuthenticated) {
    return (
      <main className="cu-auth-page">
        <section className="cu-auth-card">
          <h1 className="cu-auth-title">{isAdmin ? 'CircleUp administration' : 'Administrator access required'}</h1>
          {isAdmin ? (
            <button className="cu-auth-button cu-auth-button-primary" onClick={() => router?.navigate('/admin')}>
              Open administration
            </button>
          ) : (
            <>
              <p role="alert">This account cannot access the admin portal.</p>
              <button className="cu-auth-link-button" onClick={() => void logout().catch(() => setSubmitError('Sign out failed.'))}>
                Sign out to use another account
              </button>
            </>
          )}
        </section>
      </main>
    );
  }

  if (googlePending) {
    return (
      <main className="cu-auth-page">
        <section className="cu-auth-card">
          <GoogleCompleteProfile info={googlePending} onSession={finishGoogle} onCancel={() => setGooglePending(null)} />
        </section>
      </main>
    );
  }

  return (
    <main className="cu-auth-page">
      <section className="cu-auth-card" aria-labelledby={`${baseId}-title`}>
        <header className="cu-auth-header">
          <h1 id={`${baseId}-title`} className="cu-auth-title">
            {admin ? 'Administrator sign in' : 'Sign in to CircleUp'}
          </h1>
          <p className="cu-auth-subtitle">Enter your account email and password to continue.</p>
        </header>

        <form ref={form} aria-busy={isSubmitting} className="cu-auth-form" onSubmit={handleSubmit} noValidate>
          {notice && (
            <div className="cu-auth-banner cu-auth-banner-info" role="status">
              {notice}
            </div>
          )}

          {submitError && (
            <div className="cu-auth-banner cu-auth-banner-error" role="alert" tabIndex={-1}>
              {submitError}
            </div>
          )}

          <div className="cu-auth-field">
            <label className="cu-auth-label" htmlFor={`${baseId}-email`}>
              Email
            </label>
            <input
              id={`${baseId}-email`}
              name="email"
              type="email" autoCapitalize="none" spellCheck={false}
              autoComplete="email"
              required
              disabled={isSubmitting}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              aria-invalid={Boolean(fieldErrors.email)}
              aria-describedby={fieldErrors.email ? `${baseId}-email-error` : undefined}
              className={`cu-auth-input${fieldErrors.email ? ' cu-auth-input-invalid' : ''}`}
              placeholder="alex@example.com"
            />
            {fieldErrors.email && (
              <span id={`${baseId}-email-error`} className="cu-auth-field-error" role="alert">
                {fieldErrors.email}
              </span>
            )}
          </div>

          <div className="cu-auth-field">
            <label className="cu-auth-label" htmlFor={`${baseId}-password`}>
              Password
            </label>
            <input
              id={`${baseId}-password`}
              name="password"
              type="password"
              autoComplete="current-password"
              required
              disabled={isSubmitting}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              aria-invalid={Boolean(fieldErrors.password)}
              aria-describedby={fieldErrors.password ? `${baseId}-password-error` : undefined}
              className={`cu-auth-input${fieldErrors.password ? ' cu-auth-input-invalid' : ''}`}
              placeholder="Your password"
            />
            {fieldErrors.password && (
              <span id={`${baseId}-password-error`} className="cu-auth-field-error" role="alert">
                {fieldErrors.password}
              </span>
            )}
          </div>

          <button type="submit" className="cu-auth-button cu-auth-button-primary" disabled={isSubmitting}>
            {isSubmitting ? 'Signing in...' : 'Sign in'}
          </button>
        </form>

        {!admin && <GoogleSignInButton onCredential={(c) => void handleGoogleCredential(c)} disabled={isSubmitting} />}

        {!admin && <footer className="cu-auth-footer">
          <span>New to CircleUp?</span>
          <button
            type="button"
            className="cu-auth-link-button"
            disabled={isSubmitting}
            onClick={onNavigateRegister}
          >
            Create an account
          </button>
        </footer>}
      </section>
    </main>
  );
}

