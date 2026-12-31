import { useFormFeedback } from './useFormFeedback.ts';
import { AuthField, AuthFooter, FormError, PasswordField, PhoneField, SubmitButton } from './AuthFields.tsx';
import { AuthLayout } from './AuthLayout.tsx';
import { GoogleSignInButton } from './GoogleSignInButton.tsx';
import { GoogleCompleteProfile } from './GoogleCompleteProfile.tsx';
import { RouterContext } from '../../app/routerContext.ts';
import { useContext, useId, useRef, useState, type FormEvent } from 'react';
import { BRAND_NAME } from '../../shared/brand.ts';
import {
  DEFAULT_COUNTRY,
  confirmationProblem,
  fullPhoneNumber,
  phoneProblem,
  presentAuthError,
  useAuth,
  latestBirthDate,
  validateRegisterInput,
  type AuthSession,
  type GoogleProfileRequired,
  type RegisterFieldName,
} from '../../shared/auth/index.ts';
import { beginOnboarding } from '../friends/onboardingState.ts';
import './auth.css';

const DEFAULT_REGION = 'in-south';

type FieldName = RegisterFieldName | 'confirmation';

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
  const [country, setCountry] = useState(DEFAULT_COUNTRY);
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [dateOfBirth, setDateOfBirth] = useState('');

  const [fieldErrors, setFieldErrors] = useState<Partial<Record<FieldName, string>>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  // Changes with every refused submit, so only that moves the focus to the problem, not a check on blur.
  const [attempt, setAttempt] = useState({});
  const form = useFormFeedback(attempt, null);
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
      setAttempt({});
    } finally {
      submitting.current = false;
      setIsSubmitting(false);
    }
  }

  const request = {
    name,
    email,
    phone: fullPhoneNumber(country, phone),
    password,
    dateOfBirth,
    region: DEFAULT_REGION,
  };

  /** Every problem of the form; a field shows its own once it was left or the form was sent. */
  function findProblems(iso = country): Partial<Record<FieldName, string>> {
    return {
      ...validateRegisterInput(request, todayIso).fieldErrors,
      phone: phoneProblem(iso, phone) || undefined,
      confirmation: confirmationProblem(password, confirmation) || undefined,
    };
  }

  /** What each field needs besides its value. */
  function field(key: FieldName, setValue: (value: string) => void) {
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

    const problems = findProblems();
    if (Object.values(problems).some(Boolean)) {
      setFieldErrors(problems);
      setAttempt({});
      return;
    }

    setFieldErrors({});
    submitting.current = true;
    setIsSubmitting(true);
    try {
      const session = await register(request);
      beginOnboarding(session.user.id);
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
      setAttempt({});
    } finally {
      submitting.current = false;
      setIsSubmitting(false);
    }
  }

  if (googlePending) {
    return <GoogleCompleteProfile info={googlePending} onSession={finishGoogle} onCancel={() => setGooglePending(null)} />;
  }

  return (
    <AuthLayout title={`Create your ${BRAND_NAME} account`} titleId={`${baseId}-title`}>
      <GoogleSignInButton signUp onCredential={(c) => void handleGoogleCredential(c)} disabled={isSubmitting} />

      <form ref={form} aria-busy={isSubmitting} className="cu-auth-fields" onSubmit={handleSubmit} noValidate>
        <AuthField
          {...field('name', setName)}
          name="name"
          label="Full name"
          type="text"
          autoComplete="name"
          maxLength={120}
          value={name}
        />
        <AuthField
          {...field('email', setEmail)}
          name="email"
          label="Email"
          type="email"
          autoCapitalize="none"
          spellCheck={false}
          autoComplete="email"
          maxLength={255}
          value={email}
        />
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
          max={latestBirthDate(todayIso)}
          value={dateOfBirth}
        />
        <PasswordField
          {...field('password', setPassword)}
          name="password"
          label="Password"
          autoComplete="new-password"
          minLength={8}
          maxLength={128}
          checklist
          value={password}
        />
        <PasswordField
          {...field('confirmation', setConfirmation)}
          name="confirmPassword"
          label="Confirm password"
          autoComplete="new-password"
          maxLength={128}
          value={confirmation}
        />
        <SubmitButton loading={isSubmitting} busyText="Creating account…">Create account</SubmitButton>
        <FormError>{submitError}</FormError>
      </form>

      <AuthFooter text="Already have an account?" link="Sign in" disabled={isSubmitting} onClick={onNavigateLogin} />
    </AuthLayout>
  );
}
