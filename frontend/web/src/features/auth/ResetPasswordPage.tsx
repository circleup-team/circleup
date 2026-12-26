import { useContext, useId, useRef, useState, type FormEvent } from 'react';
import { RouterContext } from '../../app/routerContext.ts';
import { Button, useToast } from '../../components/ui/index.ts';
import {
  AuthApiError,
  confirmationProblem,
  newPasswordProblem,
  presentAuthError,
  useAuth,
} from '../../shared/auth/index.ts';
import { FormError, PasswordField, SubmitButton } from './AuthFields.tsx';
import { AuthLayout } from './AuthLayout.tsx';
import { useFormFeedback } from './useFormFeedback.ts';

export interface ResetPasswordPageProps {
  /** Token of the e-mailed link; read from the address of the page when left out. */
  token?: string;
  onRequestLink?: () => void;
}

function tokenFromAddress(): string {
  return typeof window === 'undefined' ? '' : new URLSearchParams(window.location.search).get('token')?.trim() ?? '';
}

/** Where the link in the "Forgot password" e-mail leads. */
export function ResetPasswordPage({ token: givenToken, onRequestLink }: ResetPasswordPageProps) {
  const { resetPassword } = useAuth();
  const { showToast } = useToast();
  const router = useContext(RouterContext);
  const baseId = useId();
  const submitting = useRef(false);
  const [token] = useState(() => givenToken ?? tokenFromAddress());
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [errors, setErrors] = useState<{ password?: string; confirmation?: string }>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [linkIsBad, setLinkIsBad] = useState(!token);
  const [attempt, setAttempt] = useState({});
  const form = useFormFeedback(attempt, null);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current) return;
    const problems = {
      password: newPasswordProblem(password),
      confirmation: confirmationProblem(password, confirmation),
    };
    setSubmitError(null);
    setErrors(problems);
    if (problems.password || problems.confirmation) {
      setAttempt({});
      return;
    }
    submitting.current = true;
    setIsSubmitting(true);
    try {
      await resetPassword(token, password);
      // Replaced, so Back does not lead to a link that no longer works.
      router?.navigate('/login', { replace: true });
      showToast({ tone: 'success', message: 'Password updated. Please sign in.' });
    } catch (err) {
      if (err instanceof AuthApiError && err.code === 'INVALID_OR_EXPIRED_TOKEN') {
        setLinkIsBad(true);
      } else {
        setSubmitError(presentAuthError(err, 'The password could not be changed. Please try again.').summary);
        setAttempt({});
      }
    } finally {
      submitting.current = false;
      setIsSubmitting(false);
    }
  }

  if (linkIsBad) {
    return (
      <AuthLayout title="This link doesn't work" titleId={`${baseId}-title`}>
        <p className="cu-auth-done" role="alert">
          This reset link is invalid or has expired. Each link works once, for 30 minutes.
        </p>
        <Button size="lg" fullWidth className="cu-auth-submit" onClick={onRequestLink}>Request a new link</Button>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout
      title="Choose a new password"
      titleId={`${baseId}-title`}
      subtitle="You'll be signed out on all your devices."
    >
      <form ref={form} aria-busy={isSubmitting} className="cu-auth-fields" onSubmit={handleSubmit} noValidate>
        <PasswordField
          id={`${baseId}-password`}
          name="password"
          label="New password"
          autoComplete="new-password"
          maxLength={128}
          checklist
          disabled={isSubmitting}
          value={password}
          error={errors.password}
          onChange={(value) => { setPassword(value); setErrors((old) => ({ ...old, password: '' })); }}
          onLeave={() => setErrors((old) => ({ ...old, password: newPasswordProblem(password) }))}
        />
        <PasswordField
          id={`${baseId}-confirm`}
          name="confirmPassword"
          label="Confirm new password"
          autoComplete="new-password"
          maxLength={128}
          disabled={isSubmitting}
          value={confirmation}
          error={errors.confirmation}
          onChange={(value) => { setConfirmation(value); setErrors((old) => ({ ...old, confirmation: '' })); }}
          onLeave={() => setErrors((old) => ({ ...old, confirmation: confirmationProblem(password, confirmation) }))}
        />
        <SubmitButton loading={isSubmitting} busyText="Saving…">Update password</SubmitButton>
        <FormError>{submitError}</FormError>
      </form>
    </AuthLayout>
  );
}
