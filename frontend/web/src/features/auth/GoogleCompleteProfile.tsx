import { useId, useRef, useState, type FormEvent } from 'react';
import {
  AuthApiError,
  DEFAULT_COUNTRY,
  fullPhoneNumber,
  phoneProblem,
  presentAuthError,
  useAuth,
  type AuthSession,
  type GoogleProfileRequired,
} from '../../shared/auth/index.ts';
import { BRAND_NAME } from '../../shared/brand.ts';
import { AuthField, AuthFooter, FormError, PhoneField, SubmitButton } from './AuthFields.tsx';
import { AuthLayout } from './AuthLayout.tsx';
import { useFormFeedback } from './useFormFeedback.ts';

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
  const [country, setCountry] = useState(DEFAULT_COUNTRY);
  const [phone, setPhone] = useState('');
  const [dateOfBirth, setDateOfBirth] = useState('');
  const [region, setRegion] = useState('in-south');
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<CompleteField, string>>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [attempt, setAttempt] = useState({});
  const form = useFormFeedback(attempt, null);

  function findProblems(iso = country): Partial<Record<CompleteField, string>> {
    let birth: string | undefined;
    if (!dateOfBirth) birth = 'Date of birth is required.';
    else if (!DATE_PATTERN.test(dateOfBirth) || dateOfBirth >= todayIso) {
      birth = 'Date of birth must be a valid date in the past.';
    }
    return {
      phone: phoneProblem(iso, phone) || undefined,
      dateOfBirth: birth,
      region: region.trim() ? undefined : 'Region is required.',
    };
  }

  /** What each field needs besides its value. */
  function field(key: CompleteField, setValue: (value: string) => void) {
    return {
      id: `${baseId}-${key}`,
      disabled: isSubmitting,
      error: fieldErrors[key],
      onChange: (value: string) => {
        setValue(value);
        setFieldErrors((old) => ({ ...old, [key]: undefined }));
      },
      onLeave: () => setFieldErrors((old) => ({ ...old, [key]: findProblems()[key] })),
    };
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current) return;
    setSubmitError(null);

    const errors = findProblems();
    if (Object.values(errors).some(Boolean)) {
      setFieldErrors(errors);
      setAttempt({});
      return;
    }

    setFieldErrors({});
    submitting.current = true;
    setIsSubmitting(true);
    try {
      const session = await googleComplete({
        signupToken: info.signupToken,
        phone: fullPhoneNumber(country, phone),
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
      setAttempt({});
    } finally {
      submitting.current = false;
      setIsSubmitting(false);
    }
  }

  return (
    <AuthLayout
      title="Finish creating your account"
      titleId={`${baseId}-title`}
      subtitle={`Google verified ${info.email}. We need a few more details to finish your ${BRAND_NAME} account.`}
    >
      <form ref={form} aria-busy={isSubmitting} className="cu-auth-fields" onSubmit={handleSubmit} noValidate>
        <PhoneField
          {...field('phone', setPhone)}
          name="phone"
          label="Phone"
          value={phone}
          country={country}
          onCountry={(iso) => {
            setCountry(iso);
            if (fieldErrors.phone) setFieldErrors((old) => ({ ...old, phone: findProblems(iso).phone }));
          }}
        />
        <AuthField
          {...field('dateOfBirth', setDateOfBirth)}
          name="dateOfBirth"
          label="Date of birth"
          type="date"
          autoComplete="bday"
          max={todayIso}
          value={dateOfBirth}
        />
        <AuthField
          {...field('region', setRegion)}
          name="region"
          label="Region"
          type="text"
          list={`${baseId}-regions`}
          maxLength={64}
          value={region}
        />
        <datalist id={`${baseId}-regions`}>
          {SUGGESTED_REGIONS.map((opt) => (
            <option key={opt} value={opt} />
          ))}
        </datalist>
        <SubmitButton loading={isSubmitting} busyText="Creating account…">Create account</SubmitButton>
        <FormError>{submitError}</FormError>
      </form>
      <AuthFooter link="Back" disabled={isSubmitting} onClick={onCancel} />
    </AuthLayout>
  );
}
