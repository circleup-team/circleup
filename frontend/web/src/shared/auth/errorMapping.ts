import { AuthApiError, type LoginRequest, type RegisterRequest } from './types.ts';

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
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const CONTAINS_DIGIT_PATTERN = /\d/;

/**
 * Client-side validation mirroring Auth Service {@code RegisterRequest} Jakarta constraints:
 * - required name (<= 120), valid email (<= 255), phone (<= 32)
 * - password 8..128 chars with >= 1 digit
 * - past dateOfBirth (YYYY-MM-DD); server enforces scoped R-AUTH-1 min/max age rules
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
  } else if (phone.length > 32) {
    fieldErrors.phone = 'Phone number must not exceed 32 characters.';
  }

  if (!input.password) {
    fieldErrors.password = 'Password is required.';
  } else if (input.password.length < 8 || input.password.length > 128) {
    fieldErrors.password = 'Password must be between 8 and 128 characters.';
  } else if (!CONTAINS_DIGIT_PATTERN.test(input.password)) {
    fieldErrors.password = 'Password must contain at least one number.';
  }

  if (!input.dateOfBirth) {
    fieldErrors.dateOfBirth = 'Date of birth is required.';
  } else if (!DATE_PATTERN.test(input.dateOfBirth) || input.dateOfBirth >= todayIso) {
    fieldErrors.dateOfBirth = 'Date of birth must be a valid date in the past.';
  }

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
      summary: error instanceof Error && error.message ? error.message : fallback,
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
      fieldErrors[fe.field] = fe.message;
    }
  }

  if (error.isNetworkError) {
    return {
      summary: 'Cannot reach the CircleUp API gateway. Check your connection or HTTPS certificate trust and try again.',
      fieldErrors,
      shouldClearSession: false,
    };
  }

  switch (error.code) {
    case 'AGE_NOT_ALLOWED': {
      const msg = error.message || 'Your age does not meet the registration age requirement for your region or organization.';
      fieldErrors.dateOfBirth = fieldErrors.dateOfBirth ?? msg;
      return { summary: msg, fieldErrors, shouldClearSession: false };
    }
    case 'FEATURE_DISABLED':
      return {
        summary: error.message || 'New account registration is currently disabled for your region or organization.',
        fieldErrors,
        shouldClearSession: false,
      };
    case 'DUPLICATE_EMAIL': {
      const msg = error.message || 'This email address is already registered.';
      fieldErrors.email = fieldErrors.email ?? msg;
      return { summary: msg, fieldErrors, shouldClearSession: false };
    }
    case 'DUPLICATE_PHONE': {
      const msg = error.message || 'This phone number is already registered.';
      fieldErrors.phone = fieldErrors.phone ?? msg;
      return { summary: msg, fieldErrors, shouldClearSession: false };
    }
    case 'DUPLICATE_ACCOUNT':
      return {
        summary: error.message || 'An account with this email or phone number already exists.',
        fieldErrors,
        shouldClearSession: false,
      };
    case 'INVALID_CREDENTIALS':
      return {
        summary: 'Invalid email address or password.',
        fieldErrors,
        shouldClearSession: false,
      };
    case 'ACCOUNT_LOCKED':
      return {
        summary: error.message || 'Too many failed login attempts. Your account is locked for 15 minutes.',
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
        summary: error.message || fallback,
        fieldErrors,
        shouldClearSession: error.status === 401,
      };
  }
}

