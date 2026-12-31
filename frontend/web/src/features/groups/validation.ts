import type { CreateGroupRequest, CreateInviteRequest, InviteDto } from './types.ts';
import { BRAND_NAME } from '../../shared/brand.ts';

export type GroupFormField = 'name' | 'description';
export type InviteFormField = 'channel' | 'contact' | 'expiresInHours';

export interface ValidationResult<F extends string> {
  isValid: boolean;
  fieldErrors: Partial<Record<F, string>>;
}

const EMAIL_PATTERN = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/;
const PHONE_PATTERN = /^\+?[1-9]\d{6,14}$/;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function validateGroupForm(input: CreateGroupRequest): ValidationResult<GroupFormField> {
  const fieldErrors: Partial<Record<GroupFormField, string>> = {};
  const trimmedName = input.name.trim();

  if (!trimmedName) {
    fieldErrors.name = 'Group name is required.';
  } else if (trimmedName.length > 120) {
    fieldErrors.name = 'Group name must not exceed 120 characters.';
  }

  if (input.description && input.description.trim().length > 2000) {
    fieldErrors.description = 'Description must not exceed 2000 characters.';
  }

  return {
    isValid: Object.keys(fieldErrors).length === 0,
    fieldErrors,
  };
}

export function validateInviteForm(input: CreateInviteRequest): ValidationResult<InviteFormField> {
  const fieldErrors: Partial<Record<InviteFormField, string>> = {};
  const trimmedContact = input.contact?.trim() ?? '';

  if (input.channel === 'EMAIL') {
    if (!trimmedContact) {
      fieldErrors.contact = 'Invitee email address is required.';
    } else if (!EMAIL_PATTERN.test(trimmedContact)) {
      fieldErrors.contact = 'Enter a valid email address.';
    }
  } else if (input.channel === 'PHONE') {
    const compact = trimmedContact.replace(/[\s\-()]+/g, '');
    if (!compact) {
      fieldErrors.contact = 'Invitee phone number is required.';
    } else if (!PHONE_PATTERN.test(compact)) {
      fieldErrors.contact = 'Enter a valid phone number in E.164 format (e.g. +15551234567).';
    }
  }

  if (input.expiresInHours !== undefined) {
    if (!Number.isInteger(input.expiresInHours) || input.expiresInHours < 1 || input.expiresInHours > 8760) {
      fieldErrors.expiresInHours = 'Expiration must be between 1 and 8760 hours.';
    }
  }

  return {
    isValid: Object.keys(fieldErrors).length === 0,
    fieldErrors,
  };
}

export function isValidUuid(value: string): boolean {
  return UUID_PATTERN.test(value.trim());
}

export function buildInviteShareUrl(token: string): string {
  const path = `/invites/${encodeURIComponent(token)}`;
  if (typeof window === 'undefined') {
    return path;
  }
  return `${window.location.origin}${path}`;
}

/** A link that can still be used, so that copying again does not make another one. */
export function usableInviteLink(invites: readonly InviteDto[], now = Date.now()): InviteDto | undefined {
  return invites.find(
    (invite) => invite.channel === 'LINK' && invite.status === 'PENDING' && Date.parse(invite.expiresAt) > now,
  );
}

/** An address that means "this computer": a link with it opens on no other device. */
export function isThisComputerOnly(hostname: string): boolean {
  return /^(localhost|127(\.\d+){3}|\[::1\])$/i.test(hostname);
}

/** Who can use a new invite, and whether anyone was told about it. */
export function inviteReadyText(channel: 'LINK' | 'EMAIL' | 'PHONE'): string {
  return channel === 'LINK'
    ? 'Anyone with this link can join, until it expires or you revoke it.'
    : `If they use ${BRAND_NAME} with this ${channel === 'EMAIL' ? 'email' : 'number'}, they get a notification now. ` +
        'We do not send emails or text messages, so otherwise send them the link yourself. It works for one person.';
}

/**
 * Accepts what people actually paste: a bare token, an invite link
 * (https://host/invites/TOKEN), or a link that was itself URL-encoded into the
 * path. Returns just the token.
 */
export function extractInviteToken(input: string): string {
  let value = input.trim();
  for (let i = 0; i < 3 && /%[0-9a-f]{2}/i.test(value); i++) {
    try {
      value = decodeURIComponent(value);
    } catch {
      break;
    }
  }
  const marker = value.lastIndexOf('/invites/');
  if (marker >= 0) {
    value = value.slice(marker + '/invites/'.length);
  }
  return value.split(/[/?#]/)[0].trim();
}

export function formatApiErrorMessage(err: unknown, fallback: string): string {
  if (err && typeof err === 'object' && 'message' in err && typeof err.message === 'string') {
    const raw = err.message.trim();
    if (!raw) {
      return fallback;
    }
    if (raw.toLowerCase().includes('maximum size')) {
      return 'This group has already reached its maximum member limit.';
    }
    if (raw.toLowerCase().includes('minimum join age')) {
      return 'Your account does not meet the minimum age requirement to join this group yet.';
    }
    if (raw.toLowerCase().includes('maximum group limit')) {
      return 'You have reached the maximum number of groups allowed for your account.';
    }
    if (raw.toLowerCase().includes('already a member')) {
      return 'You are already a member of this group.';
    }
    if (raw.toLowerCase().includes('expired')) {
      return 'This invite link has expired or is no longer active.';
    }
    return raw;
  }
  return fallback;
}
