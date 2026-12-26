import { useId, useRef, useState, type FormEvent } from 'react';
import {
  AuthApiError,
  presentAuthError,
  useAuth,
  type AuthSession,
  type GoogleProfileRequired,
} from '../../shared/auth/index.ts';
import { validPhone } from '../../shared/auth/errorMapping.ts';
import './auth.css';

const SUGGESTED_REGIONS = ['in-south', 'in-north', 'in-west', 'in-east', 'us-east', 'eu-west'];
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

type CompleteField = 'phone' | 'dateOfBirth' | 'region';

export interface GoogleCompleteProfileProps {
  info: GoogleProfileRequired;
  onSession: (session: AuthSession) => void;
  onCancel: () => void;
}

/**
 * Second step of a first-time Google sign-up. Google verified the email and name; the rest of the sign-up
 * rules (age, unique phone) still apply, so the server asks for date of birth, phone and region here.
 */
export function GoogleCompleteProfile({ info, onSession, onCancel }: GoogleCompleteProfileProps) {
  const { googleComplete } = useAuth();
  const baseId = useId();
  const submitting = useRef(false);
  const [todayIso] = useState(() => new Date().toISOString().slice(0, 10));
  const [phone, setPhone] = useState('');
  const [dateOfBirth, setDateOfBirth] = useState('');
  const [region, setRegion] = useState('in-south');
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<CompleteField, string>>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current) return;
    setSubmitError(null);

    const errors: Partial<Record<CompleteField, string>> = {};
    const trimmedPhone = phone.trim();
    if (!trimmedPhone) errors.phone = 'Phone number is required.';
    else if (!validPhone(trimmedPhone)) errors.phone = 'Enter a phone number with 6 to 15 digits.';
    if (!dateOfBirth) errors.dateOfBirth = 'Date of birth is required.';
    else if (!DATE_PATTERN.test(dateOfBirth) || dateOfBirth >= todayIso) {
      errors.dateOfBirth = 'Date of birth must be a valid date in the past.';
    }
    if (!region.trim()) errors.region = 'Region is required.';
    setFieldErrors(errors);
    if (Object.keys(errors).length > 0) return;

    submitting.current = true;
    setIsSubmitting(true);
    try {
      const session = await googleComplete({
        signupToken: info.signupToken,
        phone: trimmedPhone,
        dateOfBirth,
        region: region.trim(),
      });
      onSession(session);
    } catch (err) {
      if (err instanceof AuthApiError && (err.code === 'TOKEN_EXPIRED' || err.code === 'INVALID_TOKEN')) {
        setSubmitError('That took too long. Go back and choose Continue with Google again.');
      } else {
        const presented = presentAuthError(err, 'Could not finish creating your account. Please try again.');
        setSubmitError(presented.summary);
        setFieldErrors({
          phone: presented.fieldErrors.phone,
          dateOfBirth: presented.fieldErrors.dateOfBirth,
          region: presented.fieldErrors.region,
        });
      }
    } finally {
      submitting.current = false;
      setIsSubmitting(false);
    }
  }

  return (
    <>
      <header className="cu-auth-header">
        <h1 id={`${baseId}-title`} className="cu-auth-title">
          Finish creating your account
        </h1>
        <p className="cu-auth-subtitle">
          Google verified {info.email}. We need a few more details to finish your CircleUp account.
        </p>
      </header>

      <form aria-busy={isSubmitting} aria-labelledby={`${baseId}-title`} className="cu-auth-form" onSubmit={handleSubmit} noValidate>
        {submitError && (
          <div className="cu-auth-banner cu-auth-banner-error" role="alert" tabIndex={-1}>
            {submitError}
          </div>
        )}

        <div className="cu-auth-field">
          <label className="cu-auth-label" htmlFor={`${baseId}-phone`}>
            Phone number
          </label>
          <input
            id={`${baseId}-phone`}
            name="phone"
            type="tel"
            autoComplete="tel"
            required
            disabled={isSubmitting}
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            aria-invalid={Boolean(fieldErrors.phone)}
            aria-describedby={fieldErrors.phone ? `${baseId}-phone-error` : undefined}
            className={`cu-auth-input${fieldErrors.phone ? ' cu-auth-input-invalid' : ''}`}
            placeholder="+91 98765 43210"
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
            type="date"
            autoComplete="bday"
            max={todayIso}
            required
            disabled={isSubmitting}
            value={dateOfBirth}
            onChange={(e) => setDateOfBirth(e.target.value)}
            aria-invalid={Boolean(fieldErrors.dateOfBirth)}
            aria-describedby={fieldErrors.dateOfBirth ? `${baseId}-dob-error` : undefined}
            className={`cu-auth-input${fieldErrors.dateOfBirth ? ' cu-auth-input-invalid' : ''}`}
          />
          {fieldErrors.dateOfBirth && (
            <span id={`${baseId}-dob-error`} className="cu-auth-field-error" role="alert">
              {fieldErrors.dateOfBirth}
            </span>
          )}
        </div>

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

        <button type="submit" className="cu-auth-button cu-auth-button-primary" disabled={isSubmitting}>
          {isSubmitting ? 'Creating account...' : 'Create account'}
        </button>
      </form>

      <footer className="cu-auth-footer">
        <button type="button" className="cu-auth-link-button" disabled={isSubmitting} onClick={onCancel}>
          Back
        </button>
      </footer>
    </>
  );
}
