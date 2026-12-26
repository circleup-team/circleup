import type {
  CallRuleValuesDto,
  ChatRuleValuesDto,
  EventRuleValuesDto,
  ExpenseRuleValuesDto,
  MediaRuleValuesDto,
  RuleScope,
  ServiceRuleRowBase,
} from './types.ts';

/**
 * Shared logic for the per-service rule tabs (Call rules, Event rules). Both services keep one
 * row per scope in their own {@code rules} table, accept a whole-row PUT per (scope, scopeId), and
 * resolve each rule as ORG, then REGION, then GLOBAL, then a built-in default.
 */

export type RuleValue = boolean | number | null;

export type RuleValues<K extends string> = { [P in K]: RuleValue };

export interface RuleFieldSpec<K extends string> {
  key: K;
  /** Rule code from the requirements, e.g. R-CALL-2. */
  code: string;
  label: string;
  /** Narrower heading for the stored-rules table; defaults to {@link label}. */
  shortLabel?: string;
  kind: 'boolean' | 'integer';
  /** Smallest value the service accepts (integers only). */
  min?: number;
  /** Largest value the service accepts (integers only); unbounded when absent. */
  max?: number;
  /** Shown after an integer value, e.g. "minutes". */
  unit?: string;
  /** Shown after the value 1 instead of {@link unit}, e.g. "event". */
  unitOne?: string;
  /** Words for a boolean rule's two states. */
  trueLabel?: string;
  falseLabel?: string;
  help: string;
}

export interface ServiceRulesConfig<K extends string> {
  /** Used in titles and messages: "Call", "Event". */
  noun: string;
  title: string;
  subtitle: string;
  fields: readonly RuleFieldSpec<K>[];
  /** What the service falls back to when even GLOBAL has no row. */
  defaults: { [P in K]: boolean | number };
}

export type CallRuleKey = keyof CallRuleValuesDto;
export type EventRuleKey = keyof EventRuleValuesDto;
export type ChatRuleKey = keyof ChatRuleValuesDto;

export const CALL_RULES_CONFIG: ServiceRulesConfig<CallRuleKey> = {
  noun: 'Call',
  title: 'Call Rules',
  subtitle:
    'R-CALL-1 to R-CALL-5 for Call Service. ORG overrides REGION, REGION overrides GLOBAL; a blank field inherits.',
  fields: [
    {
      key: 'callsEnabled',
      code: 'R-CALL-1',
      label: 'Calls',
      kind: 'boolean',
      trueLabel: 'Enabled',
      falseLabel: 'Disabled',
      help: 'Whether users may start calls.',
    },
    {
      key: 'maxParticipants',
      code: 'R-CALL-2',
      label: 'Max participants',
      kind: 'integer',
      min: 2,
      unit: 'people',
      help: 'LiveKit room size; joins past this are refused.',
    },
    {
      key: 'maxDurationMinutes',
      code: 'R-CALL-3',
      label: 'Max duration',
      kind: 'integer',
      min: 1,
      unit: 'min',
      help: 'Calls still open after this are ended automatically.',
    },
    {
      key: 'videoAllowed',
      code: 'R-CALL-4',
      label: 'Video',
      kind: 'boolean',
      trueLabel: 'Allowed',
      falseLabel: 'Audio only',
      help: 'Whether video calls and cameras are allowed.',
    },
    {
      key: 'directCallsEnabled',
      code: 'R-CALL-5',
      label: 'Direct calls',
      kind: 'boolean',
      trueLabel: 'Enabled',
      falseLabel: 'Disabled',
      help: 'Whether users may start 1:1 personal calls.',
    },
  ],
  defaults: {
    callsEnabled: true,
    maxParticipants: 8,
    maxDurationMinutes: 60,
    videoAllowed: true,
    directCallsEnabled: true,
  },
};

export const EVENT_RULES_CONFIG: ServiceRulesConfig<EventRuleKey> = {
  noun: 'Event',
  title: 'Event Rules',
  subtitle:
    'R-EVT-1 to R-EVT-3 for Events Service. ORG overrides REGION, REGION overrides GLOBAL; a blank field inherits.',
  fields: [
    {
      key: 'eventsEnabled',
      code: 'R-EVT-1',
      label: 'Events',
      kind: 'boolean',
      trueLabel: 'Enabled',
      falseLabel: 'Disabled',
      help: 'Whether users may create events.',
    },
    {
      key: 'maxUpcomingEventsPerGroup',
      code: 'R-EVT-2',
      label: 'Max upcoming events per group',
      shortLabel: 'Upcoming / group',
      kind: 'integer',
      min: 1,
      unit: 'events',
      unitOne: 'event',
      help: 'Scheduled events a group may have that have not started yet.',
    },
    {
      key: 'maxRemindersPerEvent',
      code: 'R-EVT-3',
      label: 'Max reminders per event',
      shortLabel: 'Reminders / event',
      kind: 'integer',
      min: 0,
      unit: 'reminders',
      unitOne: 'reminder',
      help: 'Reminders one event may have; 0 turns reminders off.',
    },
  ],
  defaults: { eventsEnabled: true, maxUpcomingEventsPerGroup: 20, maxRemindersPerEvent: 3 },
};

export const CHAT_RULES_CONFIG: ServiceRulesConfig<ChatRuleKey> = {
  noun: 'Chat',
  title: 'Chat Rules',
  subtitle:
    'R-CHAT-1 to R-CHAT-4 for Chat Service. ORG overrides REGION, REGION overrides GLOBAL; a blank field inherits.',
  fields: [
    {
      key: 'chatEnabled',
      code: 'R-CHAT-1',
      label: 'Sending messages',
      shortLabel: 'Sending',
      kind: 'boolean',
      trueLabel: 'Allowed',
      falseLabel: 'Read only',
      help: 'Whether members may send messages. Reading the history stays allowed.',
    },
    {
      key: 'maxMessageLength',
      code: 'R-CHAT-2',
      label: 'Longest message',
      shortLabel: 'Max length',
      kind: 'integer',
      min: 1,
      max: 4000,
      unit: 'characters',
      unitOne: 'character',
      help: 'Longer messages are refused. An emoji counts as one character.',
    },
    {
      key: 'maxMessagesPerMinute',
      code: 'R-CHAT-3',
      label: 'Messages per minute',
      shortLabel: 'Per minute',
      kind: 'integer',
      min: 1,
      max: 600,
      unit: 'messages',
      unitOne: 'message',
      help: 'How many messages one member may send to one group each minute.',
    },
    {
      key: 'directMessagesEnabled',
      code: 'R-CHAT-4',
      label: 'Direct messages',
      shortLabel: 'Direct chats',
      kind: 'boolean',
      trueLabel: 'Enabled',
      falseLabel: 'Disabled',
      help: 'Whether users may start or send messages in 1:1 personal chats. History stays readable.',
    },
  ],
  defaults: {
    chatEnabled: true,
    maxMessageLength: 2000,
    maxMessagesPerMinute: 30,
    directMessagesEnabled: true,
  },
};

export const MAX_SCOPE_ID_LENGTH = 128;

const SCOPE_ORDER: Record<RuleScope, number> = { GLOBAL: 0, REGION: 1, ORG: 2 };

/** GLOBAL first, then regions, then organisations, each by scope ID. */
export function sortRuleRows<T extends ServiceRuleRowBase>(rows: readonly T[]): T[] {
  return [...rows].sort(
    (a, b) =>
      SCOPE_ORDER[a.scope] - SCOPE_ORDER[b.scope] || a.scopeId.localeCompare(b.scopeId),
  );
}

export function findRuleRow<T extends ServiceRuleRowBase>(
  rows: readonly T[],
  scope: RuleScope,
  scopeId: string,
): T | undefined {
  const id = scope === 'GLOBAL' ? 'GLOBAL' : scopeId.trim();
  return rows.find((row) => row.scope === scope && (scope === 'GLOBAL' || row.scopeId === id));
}

export function formatRuleValue<K extends string>(field: RuleFieldSpec<K>, value: RuleValue): string {
  if (value === null || value === undefined) {
    return 'Inherits';
  }
  if (field.kind === 'boolean') {
    return value ? (field.trueLabel ?? 'On') : (field.falseLabel ?? 'Off');
  }
  const unit = value === 1 && field.unitOne ? field.unitOne : field.unit;
  return unit ? `${value} ${unit}` : String(value);
}

/** Form text per field: '' (inherit), 'true' / 'false' for switches, digits for numbers. */
export type RuleForm<K extends string> = { [P in K]: string };

export function toRuleForm<K extends string>(
  fields: readonly RuleFieldSpec<K>[],
  values: Partial<RuleValues<K>> | null | undefined,
): RuleForm<K> {
  const form = {} as RuleForm<K>;
  for (const field of fields) {
    const value = values?.[field.key];
    form[field.key] = value === null || value === undefined ? '' : String(value);
  }
  return form;
}

export type RuleFormErrors<K extends string> = Partial<Record<K | 'scopeId' | 'form', string>>;

export interface RuleFormResult<K extends string> {
  values: RuleValues<K>;
  errors: RuleFormErrors<K>;
  ok: boolean;
}

/**
 * Checks the editor the way the service will: GLOBAL must set every rule, REGION and ORG need a
 * scope ID of 1 to 128 characters and at least one rule, and numbers must be whole and at least
 * the field's minimum.
 */
export function validateRuleForm<K extends string>(
  fields: readonly RuleFieldSpec<K>[],
  scope: RuleScope,
  scopeId: string,
  form: RuleForm<K>,
): RuleFormResult<K> {
  const errors: RuleFormErrors<K> = {};
  const values = {} as RuleValues<K>;

  if (scope !== 'GLOBAL') {
    const id = scopeId.trim();
    if (!id) {
      errors.scopeId = scope === 'REGION' ? 'Enter a region code.' : 'Enter an organization ID.';
    } else if (id.length > MAX_SCOPE_ID_LENGTH) {
      errors.scopeId = `Use at most ${MAX_SCOPE_ID_LENGTH} characters.`;
    }
  }

  for (const field of fields) {
    const raw = (form[field.key] ?? '').trim();
    if (!raw) {
      values[field.key] = null;
      if (scope === 'GLOBAL') {
        errors[field.key] = 'Required for GLOBAL.';
      }
      continue;
    }
    if (field.kind === 'boolean') {
      if (raw !== 'true' && raw !== 'false') {
        errors[field.key] = 'Choose a value.';
        values[field.key] = null;
      } else {
        values[field.key] = raw === 'true';
      }
      continue;
    }
    const parsed = Number(raw);
    const min = field.min ?? 0;
    if (!/^-?\d+$/.test(raw) || !Number.isSafeInteger(parsed)) {
      errors[field.key] = 'Enter a whole number.';
      values[field.key] = null;
    } else if (parsed < min) {
      errors[field.key] = `Must be at least ${min}.`;
      values[field.key] = null;
    } else if (field.max !== undefined && parsed > field.max) {
      errors[field.key] = `Must be at most ${field.max}.`;
      values[field.key] = null;
    } else {
      values[field.key] = parsed;
    }
  }

  if (
    scope !== 'GLOBAL' &&
    !Object.keys(errors).some((key) => key !== 'scopeId') &&
    fields.every((field) => values[field.key] === null)
  ) {
    errors.form = 'Set at least one rule. Blank fields inherit from the wider scope.';
  }

  return { values, errors, ok: Object.keys(errors).length === 0 };
}

export type RuleSource = RuleScope | 'DEFAULT';

export interface ResolvedRule<K extends string> {
  key: K;
  value: boolean | number;
  source: RuleSource;
  /** The scope ID the value came from; null for GLOBAL and DEFAULT. */
  sourceId: string | null;
}

/**
 * The rules a user in {@code regionCode} and {@code orgId} gets, as the service resolves them:
 * each rule from the org's row if it sets it, else the region's, else GLOBAL, else the default.
 * IDs are trimmed and compared case-sensitively, as the services do.
 */
export function resolveEffectiveRules<K extends string, T extends ServiceRuleRowBase & RuleValues<K>>(
  config: ServiceRulesConfig<K>,
  rows: readonly T[],
  target: { regionCode?: string; orgId?: string },
): ResolvedRule<K>[] {
  const org = target.orgId?.trim();
  const region = target.regionCode?.trim();
  const chain: { row: T | undefined; source: RuleScope }[] = [
    { row: org ? rows.find((r) => r.scope === 'ORG' && r.scopeId === org) : undefined, source: 'ORG' },
    {
      row: region ? rows.find((r) => r.scope === 'REGION' && r.scopeId === region) : undefined,
      source: 'REGION',
    },
    { row: rows.find((r) => r.scope === 'GLOBAL'), source: 'GLOBAL' },
  ];

  return config.fields.map((field) => {
    for (const link of chain) {
      const value = link.row?.[field.key] as RuleValue | undefined;
      if (value !== null && value !== undefined) {
        return {
          key: field.key,
          value,
          source: link.source,
          sourceId: link.source === 'GLOBAL' ? null : (link.row?.scopeId ?? null),
        };
      }
    }
    return { key: field.key, value: config.defaults[field.key], source: 'DEFAULT', sourceId: null };
  });
}

export type MediaRuleKey = keyof MediaRuleValuesDto;
export const MEDIA_RULES_CONFIG: ServiceRulesConfig<MediaRuleKey> = {
  noun: 'Media',
  title: 'Media Rules',
  subtitle: 'Organization settings override regional settings. Leave a field blank to inherit the wider rule.',
  fields: [
    { key: 'mediaEnabled', code: 'R-MED-1', label: 'Media uploads',
      kind: 'boolean', trueLabel: 'Enabled', falseLabel: 'Disabled', help: 'Allow this feature for users in this scope.' },
    { key: 'maxFileSizeMb', code: 'R-MED-2', label: 'Max file size (MB)',
      kind: 'integer', min: 1, help: 'Minimum allowed limit is 1.' },
    { key: 'maxAlbumsPerGroup', code: 'R-MED-3', label: 'Max folders per group',
      kind: 'integer', min: 1, help: 'Minimum allowed limit is 1.' },
    { key: 'maxItemsPerAlbum', code: 'R-MED-4', label: 'Max photos per folder',
      kind: 'integer', min: 1, help: 'Minimum allowed limit is 1.' },
  ],
  defaults: {
    mediaEnabled: true,
    maxFileSizeMb: 10,
    maxAlbumsPerGroup: 20,
    maxItemsPerAlbum: 100,
  },
};

export type ExpenseRuleKey = keyof ExpenseRuleValuesDto;
export const EXPENSE_RULES_CONFIG: ServiceRulesConfig<ExpenseRuleKey> = {
  noun: 'Expense',
  title: 'Expense Rules',
  subtitle: 'Organization settings override regional settings. Leave a field blank to inherit the wider rule.',
  fields: [
    { key: 'expensesEnabled', code: 'R-EXP-1', label: 'Expenses',
      kind: 'boolean', trueLabel: 'Enabled', falseLabel: 'Disabled', help: 'Allow this feature for users in this scope.' },
    { key: 'maxExpenseAmountCents', code: 'R-EXP-2', label: 'Max expense (paise)',
      kind: 'integer', min: 1, help: 'Minimum allowed limit is 1.' },
    { key: 'maxParticipantsPerExpense', code: 'R-EXP-3', label: 'Max participants per expense',
      kind: 'integer', min: 2, help: 'Minimum allowed limit is 2.' },
  ],
  defaults: {
    expensesEnabled: true,
    maxExpenseAmountCents: 10000000,
    maxParticipantsPerExpense: 50,
  },
};
