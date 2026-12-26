import { useId, useRef, useState, type FormEvent } from 'react';
import { emailProblem, presentAuthError, useAuth } from '../../shared/auth/index.ts';
import { AuthField, AuthFooter, FormError, SubmitButton } from './AuthFields.tsx';
import { AuthLayout } from './AuthLayout.tsx';
import { useFormFeedback } from './useFormFeedback.ts';

export interface ForgotPasswordPageProps {
  onNavigateLogin?: () => void;
}

/** Asks for the address, then says the same thing whether or not it has an account. */
export function ForgotPasswordPage({ onNavigateLogin }: ForgotPasswordPageProps) {
  const { forgotPassword } = useAuth();
  const baseId = useId();
  const submitting = useRef(false);
  const [email, setEmail] = useState('');
  const [emailError, setEmailError] = useState('');
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [sent, setSent] = useState(false);
  const [attempt, setAttempt] = useState({});
  const form = useFormFeedback(attempt, null);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current) return;
    const problem = emailProblem(email);
    setSubmitError(null);
    setEmailError(problem);
    if (problem) {
      setAttempt({});
      return;
    }
    submitting.current = true;
    setIsSubmitting(true);
    try {
      await forgotPassword(email);
      setSent(true);
    } catch (err) {
      setSubmitError(presentAuthError(err, 'The reset link could not be sent. Please try again.').summary);
      setAttempt({});
    } finally {
      submitting.current = false;
      setIsSubmitting(false);
    }
  }

  if (sent) {
    return (
      <AuthLayout title="Check your inbox" titleId={`${baseId}-title`}>
        <p className="cu-auth-done" role="status">
          If an account exists for that email, we've sent a reset link. Check your inbox.
        </p>
        <p className="cu-auth-note">The link works for 30 minutes. If it doesn't arrive, look in your spam folder.</p>
        <AuthFooter link="Back to sign in" onClick={onNavigateLogin} />
      </AuthLayout>
    );
  }

  return (
    <AuthLayout
      title="Forgot password"
      titleId={`${baseId}-title`}
      subtitle="Enter your email and we'll send you a link to choose a new password."
    >
      <form ref={form} aria-busy={isSubmitting} className="cu-auth-fields" onSubmit={handleSubmit} noValidate>
        <AuthField
          id={`${baseId}-email`}
          name="email"
          label="Email"
          type="email"
          autoCapitalize="none"
          spellCheck={false}
          autoComplete="email"
          maxLength={255}
          disabled={isSubmitting}
          value={email}
          error={emailError}
          onChange={(value) => { setEmail(value); setEmailError(''); }}
          onLeave={() => setEmailError(emailProblem(email))}
        />
        <SubmitButton loading={isSubmitting} busyText="Sending…">Send reset link</SubmitButton>
        <FormError>{submitError}</FormError>
      </form>
      <AuthFooter link="Back to sign in" disabled={isSubmitting} onClick={onNavigateLogin} />
    </AuthLayout>
  );
}
