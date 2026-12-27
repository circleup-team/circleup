import { AuthApiError, type LoginRequest, type RegisterRequest } from './types.ts';
import { BRAND_NAME } from '../brand.ts';

export type RegisterFieldName =
  | 'name'
  | 'email'
  | 'phone'
  | 'password'
  | 'dateOfBirth'
  | 'region'
  | 'orgId';

export type LoginFieldName = 'email' | 'password';

export interface FormValidationResult<K extends string> {
  isValid: boolean;
  fieldErrors: Partial<Record<K, string>>;
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export function validPhone(phone: string) {
  return /^\+?[0-9][0-9 ()-]{5,31}$/.test(phone) && /^[0-9]{6,15}$/.test(phone.replace(/\D/g, ''));
}

export function passwordProblem(current: string, next: string, confirmation: string) {
  if (!current.trim()) return 'Enter your current password.';
  if (next.length < 8 || next.length > 128 || !/\d/.test(next)) return 'Use 8 to 128 characters including a number.';
  if (new TextEncoder().encode(next).length > 72) return 'Use at most 72 UTF-8 bytes.';
  if (current === next) return 'Choose a different password.';
  if (next !== confirmation) return 'The new passwords do not match.';
  return '';
}

/** The rules of a new password, as the server checks them; empty when it is fine. */
export function newPasswordProblem(password: string): string {
  if (!password) return 'Password is required.';
  if (password.length < 8 || password.length > 128) return 'Password must be between 8 and 128 characters.';
  if (!/\d/.test(password)) return 'Password must contain at least one number.';
  if (new TextEncoder().encode(password).length > 72) return 'This password is too long. Use a shorter one.';
  return '';
}

export function confirmationProblem(password: string, confirmation: string): string {
  if (!confirmation) return 'Enter the password again.';
  return password === confirmation ? '' : 'The passwords do not match.';
}

/** Empty when the address looks right. */
export function emailProblem(email: string): string {
  const address = email.trim();
  if (!address) return 'Email address is required.';
  return address.length > 255 || !EMAIL_PATTERN.test(address) ? 'Enter a valid email address.' : '';
}

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/** The usual R-AUTH-1 minimum age. Auth Service checks the rule of the region, which may ask for more. */
const MIN_AGE = 13;

/** The last date of birth that is old enough for an account, for the calendar. */
export function latestBirthDate(todayIso: string = new Date().toISOString().slice(0, 10)): string {
  const date = `${Number(todayIso.slice(0, 4)) - MIN_AGE}${todayIso.slice(4)}`;
  // There is no 29 February thirteen years earlier.
  return date.endsWith('-02-29') ? date.replace('-29', '-28') : date;
}

/** Empty when somebody born on this date may have an account. */
export function birthDateProblem(dateOfBirth: string, todayIso?: string): string {
  if (!dateOfBirth) return 'Date of birth is required.';
  if (!DATE_PATTERN.test(dateOfBirth)) return 'Enter a valid date of birth.';
  return dateOfBirth > latestBirthDate(todayIso) ? `You must be at least ${MIN_AGE} years old to create an account.` : '';
}

/**
 * Client-side validation mirroring Auth Service {@code RegisterRequest} Jakarta constraints:
 * - required name (<= 120), valid email (<= 255), phone (<= 32)
 * - password 8..128 chars with >= 1 digit
 * - dateOfBirth (YYYY-MM-DD) at least 13 years ago; server enforces scoped R-AUTH-1 min/max age rules
 * - required region (<= 64), optional orgId (<= 128)
 */
export function validateRegisterInput(
  input: RegisterRequest,
  todayIso: string = new Date().toISOString().slice(0, 10),
): FormValidationResult<RegisterFieldName> {
  const fieldErrors: Partial<Record<RegisterFieldName, string>> = {};

  const name = input.name.trim();
  if (!name) {
    fieldErrors.name = 'Full name is required.';
  } else if (name.length > 120) {
    fieldErrors.name = 'Full name must not exceed 120 characters.';
  }

  const email = input.email.trim();
  if (!email) {
    fieldErrors.email = 'Email address is required.';
  } else if (email.length > 255 || !EMAIL_PATTERN.test(email)) {
    fieldErrors.email = 'Enter a valid email address.';
  }

  const phone = input.phone.trim();
  if (!phone) {
    fieldErrors.phone = 'Phone number is required.';
  } else if (!validPhone(phone)) {
    fieldErrors.phone = 'Enter a phone number with 6 to 15 digits.';
  } else if (phone.length > 32) {
    fieldErrors.phone = 'Phone number must not exceed 32 characters.';
  }

  const password = newPasswordProblem(input.password);
  if (password) fieldErrors.password = password;

  const birth = birthDateProblem(input.dateOfBirth, todayIso);
  if (birth) fieldErrors.dateOfBirth = birth;

  const region = input.region.trim();
  if (!region) {
    fieldErrors.region = 'Region is required.';
  } else if (region.length > 64) {
    fieldErrors.region = 'Region must not exceed 64 characters.';
  }

  const orgId = input.orgId?.trim();
  if (orgId && orgId.length > 128) {
    fieldErrors.orgId = 'Organization ID must not exceed 128 characters.';
  }

  return {
    isValid: Object.keys(fieldErrors).length === 0,
    fieldErrors,
  };
}

/**
 * Client-side validation mirroring Auth Service {@code LoginRequest}.
 */
export function validateLoginInput(input: LoginRequest): FormValidationResult<LoginFieldName> {
  const fieldErrors: Partial<Record<LoginFieldName, string>> = {};

  const email = input.email.trim();
  if (!email) {
    fieldErrors.email = 'Email address is required.';
  } else if (!EMAIL_PATTERN.test(email)) {
    fieldErrors.email = 'Enter a valid email address.';
  }

  if (!input.password) {
    fieldErrors.password = 'Password is required.';
  }

  return {
    isValid: Object.keys(fieldErrors).length === 0,
    fieldErrors,
  };
}

export interface PresentedAuthError {
  summary: string;
  fieldErrors: Partial<Record<RegisterFieldName | LoginFieldName, string>>;
  shouldClearSession: boolean;
}

/**
 * Maps Auth Service / APISIX error payloads into safe user-facing messages and inline field errors.
 */
export function presentAuthError(error: unknown, fallback = 'Authentication request failed.'): PresentedAuthError {
  if (!(error instanceof AuthApiError)) {
    return {
      summary: fallback,
      fieldErrors: {},
      shouldClearSession: false,
    };
  }

  const fieldErrors: Partial<Record<RegisterFieldName | LoginFieldName, string>> = {};
  for (const fe of error.fieldErrors) {
    if (
      fe.field === 'name' ||
      fe.field === 'email' ||
      fe.field === 'phone' ||
      fe.field === 'password' ||
      fe.field === 'dateOfBirth' ||
      fe.field === 'region' ||
      fe.field === 'orgId'
    ) {
      fieldErrors[fe.field] = 'Check this field and try again.';
    }
  }

  if (error.isNetworkError) {
    return {
      summary: `Cannot reach the ${BRAND_NAME} API gateway. Check your connection or HTTPS certificate trust and try again.`,
      fieldErrors,
      shouldClearSession: false,
    };
  }

  switch (error.code) {
    case 'AGE_NOT_ALLOWED': {
      const msg = 'Your age does not meet the registration age requirement for your region or organization.';
      fieldErrors.dateOfBirth = fieldErrors.dateOfBirth ?? msg;
      return { summary: msg, fieldErrors, shouldClearSession: false };
    }
    case 'FEATURE_DISABLED':
      return {
        summary: 'New account registration is currently disabled for your region or organization.',
        fieldErrors,
        shouldClearSession: false,
      };
    case 'DUPLICATE_EMAIL': {
      const msg = 'This email address is already registered.';
      fieldErrors.email = fieldErrors.email ?? msg;
      return { summary: msg, fieldErrors, shouldClearSession: false };
    }
    case 'DUPLICATE_PHONE': {
      const msg = 'This phone number is already registered.';
      fieldErrors.phone = fieldErrors.phone ?? msg;
      return { summary: msg, fieldErrors, shouldClearSession: false };
    }
    case 'DUPLICATE_ACCOUNT':
      return {
        summary: 'An account with this email or phone number already exists.',
        fieldErrors,
        shouldClearSession: false,
      };
    case 'INVALID_GOOGLE_TOKEN':
      return {
        summary: 'Google sign-in could not be verified. Please try again.',
        fieldErrors,
        shouldClearSession: false,
      };
    case 'GOOGLE_LOGIN_DISABLED':
      return {
        summary: 'Google sign-in is not available right now. Use your email and password.',
        fieldErrors,
        shouldClearSession: false,
      };
    case 'GOOGLE_ACCOUNT_MISMATCH':
      return {
        summary: 'This email is already linked to a different Google account.',
        fieldErrors,
        shouldClearSession: false,
      };
    case 'ACCOUNT_EXISTS':
      return {
        summary: 'This account already exists. Choose Continue with Google again to sign in.',
        fieldErrors,
        shouldClearSession: false,
      };
    case 'INVALID_CURRENT_PASSWORD':
      return { summary: 'Your current password is incorrect.', fieldErrors, shouldClearSession: false };
    case 'INVALID_CREDENTIALS':
      return {
        summary: 'Email or password is incorrect.',
        fieldErrors,
        shouldClearSession: false,
      };
    case 'INVALID_OR_EXPIRED_TOKEN':
      return {
        summary: 'This reset link is invalid or has expired.',
        fieldErrors,
        shouldClearSession: false,
      };
    case 'TOO_MANY_REQUESTS':
      return {
        summary: 'Too many requests. Wait 15 minutes and try again.',
        fieldErrors,
        shouldClearSession: false,
      };
    case 'ACCOUNT_LOCKED':
      return {
        summary: 'Too many failed login attempts. Your account is locked for 15 minutes.',
        fieldErrors,
        shouldClearSession: false,
      };
    case 'ACCOUNT_BLOCKED':
      return {
        summary: 'Your account has been blocked by an administrator. Contact support for help.',
        fieldErrors,
        shouldClearSession: true,
      };
    case 'TOKEN_EXPIRED':
    case 'TOKEN_REVOKED':
    case 'INVALID_TOKEN':
      return {
        summary: 'Your session has expired or been signed out. Please log in again.',
        fieldErrors,
        shouldClearSession: true,
      };
    default:
      return {
        summary: fallback,
        fieldErrors,
        shouldClearSession: error.status === 401,
      };
  }
}

