import type { UserRole, UserStatus, UserSummaryDto } from '../../shared/auth/types.ts';
import { parseJsonOrThrow, serviceRulesPath, type AuthorizedFetch } from './adminClient.ts';
import type { RuleValues, ServiceRulesConfig } from './serviceRules.ts';
import type { RuleScope, ServiceRuleRowBase } from './types.ts';

export interface UsersPage {
  items: UserSummaryDto[];
  total: number;
  page: number;
  size: number;
}

export type UserChange = { role: UserRole } | { status: UserStatus };
type AuthKey = 'minAge' | 'maxAge' | 'registrationEnabled';
type LocationKey = 'locationEnabled' | 'maxLiveShareDurationMinutes' | 'minSecondsBetweenUpdates';
type Row<K extends string> = ServiceRuleRowBase & RuleValues<K>;

const auth: ServiceRulesConfig<AuthKey> = {
  title: 'Auth Rules',
  noun: 'Auth',
  subtitle: 'Control new registrations. Blank organization and region fields inherit the wider rule.',
  defaults: { minAge: 13, maxAge: 100, registrationEnabled: true },
  fields: [
    { key: 'minAge', code: 'R-AUTH-1', label: 'Minimum age', kind: 'integer', min: 1,
      unit: 'years', unitOne: 'year', help: 'Youngest allowed registration age (1–150).' },
    { key: 'maxAge', code: 'R-AUTH-1', label: 'Maximum age', kind: 'integer', min: 1,
      unit: 'years', unitOne: 'year', help: 'Oldest allowed registration age (1–150).' },
    { key: 'registrationEnabled', code: 'R-AUTH-2', label: 'Registration', kind: 'boolean',
      trueLabel: 'Open', falseLabel: 'Closed', help: 'Allow new accounts to register.' },
  ],
};

const location: ServiceRulesConfig<LocationKey> = {
  title: 'Location Rules',
  noun: 'Location',
  subtitle: 'Set sharing limits. Organization overrides region, and region overrides global settings.',
  defaults: { locationEnabled: true, maxLiveShareDurationMinutes: 480, minSecondsBetweenUpdates: 2 },
  fields: [
    { key: 'locationEnabled', code: 'R-LOC-1', label: 'Location sharing', kind: 'boolean',
      trueLabel: 'Enabled', falseLabel: 'Disabled', help: 'Allow members to share their location.' },
    { key: 'maxLiveShareDurationMinutes', code: 'R-LOC-2', label: 'Maximum live share', kind: 'integer',
      min: 1, unit: 'minutes', unitOne: 'minute', help: 'Longest permitted live share in minutes.' },
    { key: 'minSecondsBetweenUpdates', code: 'R-LOC-3', label: 'Update interval', kind: 'integer',
      min: 1, unit: 'seconds', unitOne: 'second', help: 'Minimum wait between position updates in seconds.' },
  ],
};

function json(method: 'PATCH' | 'PUT', data: object): RequestInit {
  return { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) };
}

function rulesClient<K extends string, Wire>(
  request: AuthorizedFetch,
  path: string,
  config: ServiceRulesConfig<K>,
  decode: (wire: Wire) => Row<K>,
  validate: (values: RuleValues<K>, scope: RuleScope, id: string) => void,
) {
  return {
    config,
    requireLoadedRules: true,
    async loadRules() {
      const result = await parseJsonOrThrow<{ items: Wire[] }>(await request(path), 'Cannot load rules.');
      return { items: result.items.map(decode), total: result.items.length };
    },
    async saveRules(scope: RuleScope, id: string, values: RuleValues<K>) {
      const key = id.trim();
      if (scope !== 'GLOBAL' && (!key || key.length > 128 || key === '.' || key === '..' || key.includes('/'))) {
        throw new Error('Enter a valid region or organization ID.');
      }
      validate(values, scope, key);
      const response = await request(path + '/' + serviceRulesPath(scope, id), json('PUT', values));
      return decode(await parseJsonOrThrow<Wire>(response, 'Cannot save rules.'));
    },
  };
}

export function createAccountAdmin(request: AuthorizedFetch) {
  return {
    async users(query: string, page: number) {
      const params = new URLSearchParams({ page: String(page), size: '20' });
      if (query.trim()) params.set('q', query.trim());
      return parseJsonOrThrow<UsersPage>(await request('/admin/users?' + params), 'Cannot load users.');
    },
    async changeUser(id: string, change: UserChange) {
      const action = 'role' in change ? 'role' : 'status';
      const path = '/admin/users/' + encodeURIComponent(id) + '/' + action;
      return parseJsonOrThrow<UserSummaryDto>(await request(path, json('PATCH', change)), 'Cannot update user.');
    },
    auth: rulesClient(request, '/admin/auth/rules', auth, (row: Row<AuthKey>) => row,
      ({ minAge, maxAge }) => {
        if ([minAge, maxAge].some(age => age !== null && (typeof age !== 'number' || age < 1 || age > 150))) {
          throw new Error('Ages must be between 1 and 150.');
        }
        if (minAge != null && maxAge != null && minAge > maxAge) {
          throw new Error('Minimum age cannot exceed maximum age.');
        }
      }),
    location: rulesClient(request, '/admin/location/rules', location,
      ({ values, ...row }: ServiceRuleRowBase & { values: RuleValues<LocationKey> }) => ({ ...row, ...values }),
      (values, scope, id) => {
        if (scope !== 'GLOBAL' && (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(id) || /^global$/i.test(id))) {
          throw new Error('Use letters, digits, dots, underscores or hyphens. Start with a letter or digit. GLOBAL is reserved.');
        }
        if (Object.values(values).some(v => typeof v === 'number' && v > 2147483647)) {
          throw new Error('Duration and interval must fit within 2,147,483,647.');
        }
      }),
  };
}

export type AccountAdmin = ReturnType<typeof createAccountAdmin>;
