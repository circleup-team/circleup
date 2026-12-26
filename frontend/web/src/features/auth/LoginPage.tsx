import { useFormFeedback } from './useFormFeedback.ts';
import { AuthField, AuthFooter, FormError, PasswordField, SubmitButton } from './AuthFields.tsx';
import { AuthLayout } from './AuthLayout.tsx';
import { GoogleSignInButton } from './GoogleSignInButton.tsx';
import { GoogleCompleteProfile } from './GoogleCompleteProfile.tsx';
import { RouterContext } from '../../app/routerContext.ts';
import { useContext, useId, useRef, useState, type FormEvent } from 'react';
import { BRAND_NAME } from '../../shared/brand.ts';
import { isFlagOn } from '../../shared/flags/index.ts';
import {
  emailProblem,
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
  /** Invoked when user clicks Forgot password?; the link is hidden while the feature is off. */
  onForgotPassword?: () => void;
  /** Optional notice shown above form (e.g. after sign-out or expired session). */
  notice?: string;
  admin?: boolean;
}

/**
 * Login page authenticating email and password via {@code POST /api/v1/auth/login}.
 */
export function LoginPage({ onSuccess, onNavigateRegister, onForgotPassword, notice, admin = false }: LoginPageProps) {
  const { login, googleSignIn, takeDestination, isAdmin, isAuthenticated, isInitializing, logout } = useAuth();
  const router = useContext(RouterContext);
  const submitting = useRef(false);
  const baseId = useId();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<LoginFieldName, string>>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  // Changes with every refused submit, so only that moves the focus to the problem, not a check on blur.
  const [attempt, setAttempt] = useState({});
  const form = useFormFeedback(attempt, null);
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
      setAttempt({});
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
      setAttempt({});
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
      setAttempt({});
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
          <h1 className="cu-auth-title">{isAdmin ? `${BRAND_NAME} administration` : 'Administrator access required'}</h1>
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
    return <GoogleCompleteProfile info={googlePending} onSession={finishGoogle} onCancel={() => setGooglePending(null)} />;
  }

  return (
    <AuthLayout title={admin ? 'Administrator sign in' : `Sign in to ${BRAND_NAME}`} titleId={`${baseId}-title`}>
      {notice && <p className="cu-auth-notice" role="status">{notice}</p>}

      {!admin && <GoogleSignInButton onCredential={(c) => void handleGoogleCredential(c)} disabled={isSubmitting} />}

      <form ref={form} aria-busy={isSubmitting} className="cu-auth-fields" onSubmit={handleSubmit} noValidate>
        <AuthField
          id={`${baseId}-email`}
          name="email"
          label="Email"
          type="email"
          autoCapitalize="none"
          spellCheck={false}
          autoComplete="email"
          disabled={isSubmitting}
          value={email}
          error={fieldErrors.email}
          onChange={(value) => {
            setEmail(value);
            setFieldErrors((old) => ({ ...old, email: undefined }));
          }}
          onLeave={() => setFieldErrors((old) => ({ ...old, email: emailProblem(email) || undefined }))}
        />
        <PasswordField
          id={`${baseId}-password`}
          name="password"
          label="Password"
          autoComplete="current-password"
          disabled={isSubmitting}
          value={password}
          error={fieldErrors.password}
          onChange={(value) => {
            setPassword(value);
            setFieldErrors((old) => ({ ...old, password: undefined }));
          }}
          aside={!admin && isFlagOn('FEATURE_PASSWORD_RESET') && (
            <button type="button" className="cu-auth-link" disabled={isSubmitting} onClick={onForgotPassword}>
              Forgot password?
            </button>
          )}
        />
        <SubmitButton loading={isSubmitting} busyText="Signing in…">Sign in</SubmitButton>
        <FormError>{submitError}</FormError>
      </form>

      {!admin && (
        <AuthFooter text="New here?" link="Create an account" disabled={isSubmitting} onClick={onNavigateRegister} />
      )}
    </AuthLayout>
  );
}
