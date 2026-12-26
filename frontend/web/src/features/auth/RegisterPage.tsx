import { useFormFeedback } from './useFormFeedback.ts';
import { GoogleSignInButton } from './GoogleSignInButton.tsx';
import { GoogleCompleteProfile } from './GoogleCompleteProfile.tsx';
import { RouterContext } from '../../app/routerContext.ts';
import { useContext, useId, useRef, useState, type FormEvent } from 'react';
import {
  presentAuthError,
  useAuth,
  validateRegisterInput,
  type AuthSession,
  type GoogleProfileRequired,
  type RegisterFieldName,
} from '../../shared/auth/index.ts';
import './auth.css';

const SUGGESTED_REGIONS = ['in-south', 'in-north', 'in-west', 'in-east', 'us-east', 'eu-west'];

export interface RegisterPageProps {
  /** Invoked after successful sign-up so router can navigate to the authenticated home view. */
  onSuccess?: (session: AuthSession) => void;
  /** Invoked when user chooses to sign into an existing account. */
  onNavigateLogin?: () => void;
}

/**
 * Registration page collecting all fields required by {@code RegisterRequest} and displaying
 * inline validation plus server {@code R-AUTH-1} / {@code R-AUTH-2} / duplicate errors.
 */
export function RegisterPage({ onSuccess, onNavigateLogin }: RegisterPageProps) {
  const { register, googleSignIn, takeDestination } = useAuth();
  const router = useContext(RouterContext);
  const submitting = useRef(false);
  const baseId = useId();
  const [todayIso] = useState(() => new Date().toISOString().slice(0, 10));

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [dateOfBirth, setDateOfBirth] = useState('');
  const [region, setRegion] = useState('in-south');
  const [orgId, setOrgId] = useState('');

  const [fieldErrors, setFieldErrors] = useState<Partial<Record<RegisterFieldName, string>>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const form = useFormFeedback(fieldErrors, submitError);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [googlePending, setGooglePending] = useState<GoogleProfileRequired | null>(null);

  function finishGoogle(session: AuthSession) {
    const destination = takeDestination();
    if (router && destination && destination.startsWith('/invites/')) {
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

  const hasMinLength = password.length >= 8;
  const hasDigit = /\d/.test(password);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current) return;
    setSubmitError(null);

    const request = {
      name,
      email,
      phone,
      password,
      dateOfBirth,
      region,
      orgId: orgId.trim() ? orgId.trim() : undefined,
    };

    const validation = validateRegisterInput(request, todayIso);
    if (!validation.isValid) {
      setFieldErrors(validation.fieldErrors);
      return;
    }

    setFieldErrors({});
    submitting.current = true;
    setIsSubmitting(true);
    try {
      const session = await register(request);
      const destination = takeDestination();
      if (router && destination && destination.startsWith('/invites/')) {
        router.navigate(destination, { replace: true });
      } else {
        onSuccess?.(session);
      }
    } catch (err) {
      const presented = presentAuthError(err, 'Registration could not be completed. Please review your details.');
      setSubmitError(presented.summary);
      setFieldErrors(presented.fieldErrors);
    } finally {
      submitting.current = false;
      setIsSubmitting(false);
    }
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
            Create your CircleUp account
          </h1>
          <p className="cu-auth-subtitle">
            Register once to join family and friend circles for sharing moments, expenses, and live maps.
          </p>
        </header>

        <form ref={form} aria-busy={isSubmitting} className="cu-auth-form" onSubmit={handleSubmit} noValidate>
          {submitError && (
            <div className="cu-auth-banner cu-auth-banner-error" role="alert" tabIndex={-1}>
              {submitError}
            </div>
          )}

          <div className="cu-auth-field">
            <label className="cu-auth-label" htmlFor={`${baseId}-name`}>
              Full name
            </label>
            <input
              id={`${baseId}-name`}
              name="name"
              type="text"
              autoComplete="name"
              maxLength={120}
              required
              disabled={isSubmitting}
              value={name}
              onChange={(e) => setName(e.target.value)}
              aria-invalid={Boolean(fieldErrors.name)}
              aria-describedby={fieldErrors.name ? `${baseId}-name-error` : undefined}
              className={`cu-auth-input${fieldErrors.name ? ' cu-auth-input-invalid' : ''}`}
              placeholder="Aarav Nair"
            />
            {fieldErrors.name && (
              <span id={`${baseId}-name-error`} className="cu-auth-field-error" role="alert">
                {fieldErrors.name}
              </span>
            )}
          </div>

          <div className="cu-auth-field">
            <label className="cu-auth-label" htmlFor={`${baseId}-email`}>
              Email
            </label>
            <input
              id={`${baseId}-email`}
              name="email"
              type="email" autoCapitalize="none" spellCheck={false}
              autoComplete="email"
              maxLength={255}
              required
              disabled={isSubmitting}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              aria-invalid={Boolean(fieldErrors.email)}
              aria-describedby={fieldErrors.email ? `${baseId}-email-error` : undefined}
              className={`cu-auth-input${fieldErrors.email ? ' cu-auth-input-invalid' : ''}`}
              placeholder="aarav@example.com"
            />
            {fieldErrors.email && (
              <span id={`${baseId}-email-error`} className="cu-auth-field-error" role="alert">
                {fieldErrors.email}
              </span>
            )}
          </div>

          <div className="cu-auth-row">
            <div className="cu-auth-field">
              <label className="cu-auth-label" htmlFor={`${baseId}-phone`}>
                Phone number
              </label>
              <input
                id={`${baseId}-phone`}
                name="phone"
                type="tel"
                autoComplete="tel"
                maxLength={32}
                required
                disabled={isSubmitting}
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                aria-invalid={Boolean(fieldErrors.phone)}
                aria-describedby={fieldErrors.phone ? `${baseId}-phone-error` : undefined}
                className={`cu-auth-input${fieldErrors.phone ? ' cu-auth-input-invalid' : ''}`}
                placeholder="+919876543210"
              />
              {fieldErrors.phone && (
                <span id={`${baseId}-phone-error`} className="cu-auth-field-error" role="alert">
                  {fieldErrors.phone}
                </span>
              )}
            </div>

            <div className="cu-auth-field">
              <label className="cu-auth-label" htmlFor={`${baseId}-dob`}>
                Date of birth
              </label>
              <input
                id={`${baseId}-dob`}
                name="dateOfBirth"
                type="date" autoComplete="bday"
                max={todayIso}
                required
                disabled={isSubmitting}
                value={dateOfBirth}
                onChange={(e) => setDateOfBirth(e.target.value)}
                aria-invalid={Boolean(fieldErrors.dateOfBirth)}
                aria-describedby={fieldErrors.dateOfBirth ? `${baseId}-dateOfBirth-error` : undefined}
                className={`cu-auth-input${fieldErrors.dateOfBirth ? ' cu-auth-input-invalid' : ''}`}
              />
              {fieldErrors.dateOfBirth && (
                <span id={`${baseId}-dateOfBirth-error`} className="cu-auth-field-error" role="alert">
                  {fieldErrors.dateOfBirth}
                </span>
              )}
            </div>
          </div>

          <div className="cu-auth-row">
            <div className="cu-auth-field">
              <label className="cu-auth-label" htmlFor={`${baseId}-region`}>
                Region
              </label>
              <input
                id={`${baseId}-region`}
                name="region"
                type="text"
                list={`${baseId}-regions`}
                maxLength={64}
                required
                disabled={isSubmitting}
                value={region}
                onChange={(e) => setRegion(e.target.value)}
                aria-invalid={Boolean(fieldErrors.region)}
                aria-describedby={fieldErrors.region ? `${baseId}-region-error` : undefined}
                className={`cu-auth-input${fieldErrors.region ? ' cu-auth-input-invalid' : ''}`}
                placeholder="in-south"
              />
              <datalist id={`${baseId}-regions`}>
                {SUGGESTED_REGIONS.map((opt) => (
                  <option key={opt} value={opt} />
                ))}
              </datalist>
              {fieldErrors.region && (
                <span id={`${baseId}-region-error`} className="cu-auth-field-error" role="alert">
                  {fieldErrors.region}
                </span>
              )}
            </div>

            <div className="cu-auth-field">
              <label className="cu-auth-label" htmlFor={`${baseId}-orgId`}>
                Organization ID <span className="cu-auth-optional">(optional)</span>
              </label>
              <input
                id={`${baseId}-orgId`}
                name="orgId"
                type="text"
                maxLength={128}
                disabled={isSubmitting}
                value={orgId}
                onChange={(e) => setOrgId(e.target.value)}
                aria-invalid={Boolean(fieldErrors.orgId)}
                aria-describedby={fieldErrors.orgId ? `${baseId}-orgId-error` : undefined}
                className={`cu-auth-input${fieldErrors.orgId ? ' cu-auth-input-invalid' : ''}`}
                placeholder="org-demo"
              />
              {fieldErrors.orgId && (
                <span id={`${baseId}-orgId-error`} className="cu-auth-field-error" role="alert">
                  {fieldErrors.orgId}
                </span>
              )}
            </div>
          </div>

          <div className="cu-auth-field">
            <label className="cu-auth-label" htmlFor={`${baseId}-password`}>
              Password
            </label>
            <input
              id={`${baseId}-password`}
              name="password"
              type="password"
              autoComplete="new-password"
              minLength={8}
              maxLength={128}
              required
              disabled={isSubmitting}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              aria-invalid={Boolean(fieldErrors.password)}
              aria-describedby={fieldErrors.password ? `${baseId}-password-error` : undefined}
              className={`cu-auth-input${fieldErrors.password ? ' cu-auth-input-invalid' : ''}`}
              placeholder="8+ characters, 1 number"
            />
            <ul className="cu-auth-hint-list" aria-label="Password requirements">
              <li className={hasMinLength ? 'cu-auth-hint-ok' : 'cu-auth-hint-pending'}>
                {hasMinLength ? 'OK:' : '-'} At least 8 characters
              </li>
              <li className={hasDigit ? 'cu-auth-hint-ok' : 'cu-auth-hint-pending'}>
                {hasDigit ? 'OK:' : '-'} Contains a number
              </li>
            </ul>
            {fieldErrors.password && (
              <span id={`${baseId}-password-error`} className="cu-auth-field-error" role="alert">
                {fieldErrors.password}
              </span>
            )}
          </div>

          <button type="submit" className="cu-auth-button cu-auth-button-primary" disabled={isSubmitting}>
            {isSubmitting ? 'Creating account...' : 'Create account'}
          </button>
        </form>

        <GoogleSignInButton onCredential={(c) => void handleGoogleCredential(c)} disabled={isSubmitting} />

        <footer className="cu-auth-footer">
          <span>Already have an account?</span>
          <button
            type="button"
            className="cu-auth-link-button"
            disabled={isSubmitting}
            onClick={onNavigateLogin}
          >
            Sign in
          </button>
        </footer>
      </section>
    </main>
  );
}
