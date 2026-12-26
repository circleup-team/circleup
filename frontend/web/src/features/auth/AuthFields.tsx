import { useState, type FocusEvent, type InputHTMLAttributes, type ReactNode } from 'react';
import { Button, Icon } from '../../components/ui/index.ts';
import { COUNTRIES, callingCode } from '../../shared/auth/index.ts';

interface FieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'id' | 'onChange' | 'onBlur' | 'value'> {
  id: string;
  name: string;
  label: string;
  value: string;
  error?: string;
  onChange: (value: string) => void;
  /** Checks the field when the person leaves it. */
  onLeave?: () => void;
}

function FieldError({ id, children }: { id: string; children?: string }) {
  if (!children) return null;
  return (
    <span id={id} className="cu-auth-error" role="alert">
      <Icon name="info" size={16} />
      {children}
    </span>
  );
}

/**
 * Leaving a field for a button must not add an error line: the button would move away under the
 * pointer. Submitting checks every field anyway.
 */
function leavesForButton(event: FocusEvent) {
  return event.relatedTarget instanceof HTMLButtonElement;
}

function describedBy(...ids: (string | false | undefined)[]) {
  return ids.filter(Boolean).join(' ') || undefined;
}

export function AuthField({ id, label, value, error, onChange, onLeave, ...input }: FieldProps) {
  return (
    <div className="cu-auth-group">
      <label className="cu-auth-name" htmlFor={id}>{label}</label>
      <input
        {...input}
        id={id}
        className="cu-auth-control"
        required
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onBlur={(event) => value && !leavesForButton(event) && onLeave?.()}
        aria-invalid={Boolean(error)}
        aria-describedby={describedBy(error && `${id}-error`)}
      />
      <FieldError id={`${id}-error`}>{error}</FieldError>
    </div>
  );
}

export interface PasswordFieldProps extends FieldProps {
  /** Shown at the right of the label, such as "Forgot password?". */
  aside?: ReactNode;
  /** Shows the rules of a new password and ticks each one off while typing. */
  checklist?: boolean;
}

export function PasswordField({
  id, label, value, error, onChange, onLeave, aside, checklist = false, disabled, ...input
}: PasswordFieldProps) {
  const [shown, setShown] = useState(false);
  const rules = [
    { text: 'At least 8 characters', met: value.length >= 8 },
    { text: 'Contains a number', met: /\d/.test(value) },
  ];
  return (
    <div className="cu-auth-group">
      <label className="cu-auth-name" htmlFor={id}>{label}</label>
      <div className="cu-auth-password">
        <input
          {...input}
          id={id}
          className="cu-auth-control"
          type={shown ? 'text' : 'password'}
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          required
          disabled={disabled}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          onBlur={(event) => value && !leavesForButton(event) && onLeave?.()}
          aria-invalid={Boolean(error)}
          aria-describedby={describedBy(error && `${id}-error`, checklist && `${id}-rules`)}
        />
        <button
          type="button"
          className={shown ? 'cu-auth-eye cu-auth-eye-on' : 'cu-auth-eye'}
          aria-label={shown ? 'Hide password' : 'Show password'}
          aria-controls={id}
          disabled={disabled}
          onClick={() => setShown(!shown)}
        >
          <Icon name="eye" size={20} />
        </button>
      </div>
      {/* After the input, so Tab goes from the email to the password; drawn next to the label. */}
      {aside && <span className="cu-auth-aside">{aside}</span>}
      {checklist && (
        <ul id={`${id}-rules`} className="cu-auth-rules" aria-label="Password requirements">
          {rules.map((rule) => (
            <li key={rule.text} className={rule.met ? 'cu-auth-rule-met' : undefined}>
              <span className="cu-auth-rule-mark" aria-hidden="true">{rule.met && <Icon name="check" size={14} />}</span>
              {rule.text}
              <span className="cu-sr-only">{rule.met ? ' (done)' : ' (not yet)'}</span>
            </li>
          ))}
        </ul>
      )}
      <FieldError id={`${id}-error`}>{error}</FieldError>
    </div>
  );
}

export interface PhoneFieldProps extends FieldProps {
  country: string;
  onCountry: (iso: string) => void;
}

export function PhoneField({
  id, label, value, error, onChange, onLeave, country, onCountry, disabled, ...input
}: PhoneFieldProps) {
  return (
    <div className="cu-auth-group">
      <label className="cu-auth-name" htmlFor={id}>{label}</label>
      <div className="cu-auth-phone">
        <span className="cu-auth-country">
          <select
            className="cu-auth-control"
            aria-label="Country code"
            autoComplete="tel-country-code"
            disabled={disabled}
            value={country}
            onChange={(event) => onCountry(event.target.value)}
          >
            {COUNTRIES.map((entry) => (
              <option key={entry.iso} value={entry.iso}>{`${entry.name} (+${entry.code})`}</option>
            ))}
          </select>
          {/* The closed list has room for the code only. */}
          <span className="cu-auth-country-code" aria-hidden="true">
            +{callingCode(country)}
            <Icon name="down" size={16} />
          </span>
        </span>
        <input
          {...input}
          id={id}
          className="cu-auth-control"
          type="tel"
          autoComplete="tel"
          maxLength={32}
          required
          disabled={disabled}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          onBlur={(event) => value && !leavesForButton(event) && onLeave?.()}
          aria-invalid={Boolean(error)}
          aria-describedby={describedBy(error && `${id}-error`)}
        />
      </div>
      <FieldError id={`${id}-error`}>{error}</FieldError>
    </div>
  );
}

export function SubmitButton({ loading, busyText, children }: { loading: boolean; busyText: string; children: string }) {
  return (
    <Button type="submit" size="lg" fullWidth loading={loading} className="cu-auth-submit">
      {loading ? busyText : children}
    </Button>
  );
}

/** One message about the whole form, under it. The class is what useFormFeedback looks for. */
export function FormError({ children }: { children: string | null }) {
  if (!children) return null;
  return (
    <div className="cu-auth-form-error cu-auth-banner-error" role="alert" tabIndex={-1}>
      <Icon name="info" size={18} />
      <span>{children}</span>
    </div>
  );
}

export function AuthFooter({ text, link, onClick, disabled }: {
  text?: string; link: string; onClick?: () => void; disabled?: boolean;
}) {
  return (
    <footer className="cu-auth-foot">
      {text && <span>{text}</span>}
      <button type="button" className="cu-auth-link" disabled={disabled} onClick={onClick}>{link}</button>
    </footer>
  );
}
