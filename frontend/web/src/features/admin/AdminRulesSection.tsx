import { useCallback, useEffect, useId, useState, type FormEvent } from 'react';
import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  Input,
  useToast,
} from '../../components/ui/index.ts';
import type { AdminClient } from './adminClient.ts';
import { formatAdminApiError } from './adminClient.ts';
import { AdminApiError, type RuleResponseDto, type RuleScope, type RuleSetDto } from './types.ts';
import './admin.css';

export interface AdminRulesSectionProps {
  client: AdminClient;
}

interface RulesFormState {
  minGroupSize: string;
  maxGroupSize: string;
  minAge: string;
  maxAge: string;
  maxImageMb: string;
  maxCallUsers: string;
}

const DEFAULT_FORM_STATE: RulesFormState = {
  minGroupSize: '2',
  maxGroupSize: '50',
  minAge: '13',
  maxAge: '120',
  maxImageMb: '10',
  maxCallUsers: '8',
};

function toFormState(rules: RuleSetDto | null | undefined): RulesFormState {
  return {
    minGroupSize: rules?.minGroupSize != null ? String(rules.minGroupSize) : '',
    maxGroupSize: rules?.maxGroupSize != null ? String(rules.maxGroupSize) : '',
    minAge: rules?.minAge != null ? String(rules.minAge) : '',
    maxAge: rules?.maxAge != null ? String(rules.maxAge) : '',
    maxImageMb: rules?.maxImageMb != null ? String(rules.maxImageMb) : '',
    maxCallUsers: rules?.maxCallUsers != null ? String(rules.maxCallUsers) : '',
  };
}

function parseOptionalPositiveInt(raw: string, label: string): { value: number | null; error?: string } {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { value: null };
  }
  const parsed = Number(trimmed);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    return { value: null, error: `${label} must be a positive whole number.` };
  }
  return { value: parsed };
}

export function AdminRulesSection({ client }: AdminRulesSectionProps) {
  const scopeSelectId = useId();
  const { showToast } = useToast();

  const [scope, setScope] = useState<RuleScope>('GLOBAL');
  const [scopeId, setScopeId] = useState('');
  const [storedRule, setStoredRule] = useState<RuleResponseDto | null>(null);
  const [effectiveRule, setEffectiveRule] = useState<RuleSetDto | null>(null);
  const [form, setForm] = useState<RulesFormState>(DEFAULT_FORM_STATE);
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<keyof RulesFormState | 'scopeId', string>>>({});

  const [loading, setLoading] = useState(true);
  const [missingScopeOverride, setMissingScopeOverride] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const loadScope = useCallback(
    async (targetScope: RuleScope, targetScopeId: string) => {
      if (targetScope !== 'GLOBAL' && !targetScopeId.trim()) {
        setFieldErrors({ scopeId: `Enter a ${targetScope.toLowerCase()} ID to load.` });
        return;
      }

      setLoading(true);
      setError(null);
      setFieldErrors({});
      setMissingScopeOverride(false);

      try {
        const orgParam = targetScope === 'ORG' ? targetScopeId.trim() : undefined;
        const regionParam = targetScope === 'REGION' ? targetScopeId.trim() : undefined;
        const [storedResult, effectiveResult] = await Promise.allSettled([
          client.getRules(targetScope, targetScopeId),
          client.getEffectiveRules(orgParam, regionParam),
        ]);

        if (effectiveResult.status === 'fulfilled') {
          setEffectiveRule(effectiveResult.value);
        } else {
          setEffectiveRule(null);
        }

        if (storedResult.status === 'fulfilled') {
          setStoredRule(storedResult.value);
          setForm(toFormState(storedResult.value.rules));
        } else if (storedResult.reason instanceof AdminApiError && storedResult.reason.status === 404) {
          setStoredRule(null);
          setMissingScopeOverride(true);
          setForm(toFormState(null));
        } else {
          setStoredRule(null);
          setError(formatAdminApiError(storedResult.reason, 'Could not load rules.'));
        }
      } finally {
        setLoading(false);
      }
    },
    [client],
  );

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadScope('GLOBAL', '');
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadScope]);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setError(null);

    const nextErrors: Partial<Record<keyof RulesFormState | 'scopeId', string>> = {};
    if (scope !== 'GLOBAL' && !scopeId.trim()) {
      nextErrors.scopeId = `${scope} scope requires a non-blank ID.`;
    }

    const minGroupSize = parseOptionalPositiveInt(form.minGroupSize, 'Min group size');
    const maxGroupSize = parseOptionalPositiveInt(form.maxGroupSize, 'Max group size');
    const minAge = parseOptionalPositiveInt(form.minAge, 'Min age');
    const maxAge = parseOptionalPositiveInt(form.maxAge, 'Max age');
    const maxImageMb = parseOptionalPositiveInt(form.maxImageMb, 'Max image MB');
    const maxCallUsers = parseOptionalPositiveInt(form.maxCallUsers, 'Max call users');

    if (minGroupSize.error) nextErrors.minGroupSize = minGroupSize.error;
    if (maxGroupSize.error) nextErrors.maxGroupSize = maxGroupSize.error;
    if (minAge.error) nextErrors.minAge = minAge.error;
    if (maxAge.error) nextErrors.maxAge = maxAge.error;
    if (maxImageMb.error) nextErrors.maxImageMb = maxImageMb.error;
    if (maxCallUsers.error) nextErrors.maxCallUsers = maxCallUsers.error;

    if (scope === 'GLOBAL') {
      if (minGroupSize.value === null) nextErrors.minGroupSize = 'Required for GLOBAL scope.';
      if (maxGroupSize.value === null) nextErrors.maxGroupSize = 'Required for GLOBAL scope.';
      if (minAge.value === null) nextErrors.minAge = 'Required for GLOBAL scope.';
      if (maxAge.value === null) nextErrors.maxAge = 'Required for GLOBAL scope.';
      if (maxImageMb.value === null) nextErrors.maxImageMb = 'Required for GLOBAL scope.';
      if (maxCallUsers.value === null) nextErrors.maxCallUsers = 'Required for GLOBAL scope.';
    }

    if (
      minGroupSize.value !== null &&
      maxGroupSize.value !== null &&
      minGroupSize.value > maxGroupSize.value
    ) {
      nextErrors.minGroupSize = 'Min group size cannot exceed max group size.';
    }
    if (minAge.value !== null && maxAge.value !== null && minAge.value > maxAge.value) {
      nextErrors.minAge = 'Min age cannot exceed max age.';
    }

    if (Object.keys(nextErrors).length > 0) {
      setFieldErrors(nextErrors);
      return;
    }

    setFieldErrors({});
    setSaving(true);
    try {
      const saved = await client.updateRules({
        scope,
        scopeId: scope === 'GLOBAL' ? undefined : scopeId.trim(),
        rules: {
          minGroupSize: minGroupSize.value,
          maxGroupSize: maxGroupSize.value,
          minAge: minAge.value,
          maxAge: maxAge.value,
          maxImageMb: maxImageMb.value,
          maxCallUsers: maxCallUsers.value,
        },
      });
      setStoredRule(saved);
      setMissingScopeOverride(false);
      setForm(toFormState(saved.rules));

      const refreshedEffective = await client.getEffectiveRules(
        scope === 'ORG' ? scopeId.trim() : undefined,
        scope === 'REGION' ? scopeId.trim() : undefined,
      );
      setEffectiveRule(refreshedEffective);

      showToast({
        tone: 'success',
        title: 'Rules updated',
        message: `${saved.scope}${saved.scopeId ? ` (${saved.scopeId})` : ''} rules saved (v${saved.version}).`,
      });
    } catch (err) {
      setError(formatAdminApiError(err, 'Unable to update rules.'));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="cu-admin-content">
      <Card
        title="Platform & Group Rules"
        subtitle="Manage GLOBAL, REGION, and ORG rule overrides with audit logging and Redis cache invalidation."
        actions={
          storedRule && <Badge tone="accent">Version {storedRule.version}</Badge>
        }
      >
        <div className="cu-admin-toolbar">
          <div className="cu-admin-select-wrap">
            <label className="cu-field-label" htmlFor={scopeSelectId}>
              Rule scope
            </label>
            <select
              id={scopeSelectId}
              className="cu-admin-select"
              value={scope}
              onChange={(e) => {
                const nextScope = e.target.value as RuleScope;
                setScope(nextScope);
                setFieldErrors({});
                if (nextScope === 'GLOBAL') {
                  setScopeId('');
                  void loadScope('GLOBAL', '');
                }
              }}
            >
              <option value="GLOBAL">GLOBAL</option>
              <option value="REGION">REGION</option>
              <option value="ORG">ORG</option>
            </select>
          </div>

          {scope !== 'GLOBAL' && (
            <div className="cu-admin-search">
              <Input
                label={scope === 'REGION' ? 'Region code' : 'Organization ID'}
                placeholder={scope === 'REGION' ? 'e.g. IN or EU' : 'e.g. college-a'}
                value={scopeId}
                error={fieldErrors.scopeId}
                onChange={(e) => {
                  setScopeId(e.target.value);
                  setFieldErrors((prev) => ({ ...prev, scopeId: undefined }));
                }}
              />
            </div>
          )}

          <Button
            variant="secondary"
            size="md"
            disabled={loading}
            onClick={() => void loadScope(scope, scopeId)}
          >
            Load scope
          </Button>
        </div>
      </Card>

      {loading && (
        <Card aria-busy="true" aria-label="Loading rules">
          <div className="cu-admin-skeleton cu-admin-skeleton-line" />
          <div className="cu-admin-skeleton cu-admin-skeleton-line" />
          <div className="cu-admin-skeleton cu-admin-skeleton-line cu-admin-skeleton-short" />
        </Card>
      )}

      {!loading && error && (
        <Alert
          tone="danger"
          title="Could not load or save rules"
          actions={
            <Button variant="secondary" size="sm" onClick={() => void loadScope(scope, scopeId)}>
              Retry
            </Button>
          }
        >
          {error}
        </Alert>
      )}

      {!loading && missingScopeOverride && (
        <Alert tone="info" title={`No ${scope} override stored yet`}>
          Leave any field blank to inherit from lower-precedence scopes, or fill values below and save
          to create an override for {scopeId.trim()}.
        </Alert>
      )}

      {!loading && !error && (
        <Card
          title={
            scope === 'GLOBAL'
              ? 'Edit GLOBAL Defaults'
              : `Edit ${scope} Override (${scopeId.trim() || 'unsaved'})`
          }
          subtitle={
            scope === 'GLOBAL'
              ? 'All 6 fields are required for GLOBAL scope.'
              : 'Blank fields inherit their effective values from REGION or GLOBAL.'
          }
        >
          <form className="cu-admin-content" onSubmit={handleSubmit} noValidate>
            <div className="cu-admin-rules-grid">
              <Input
                label="Min group size"
                type="number"
                min={1}
                value={form.minGroupSize}
                error={fieldErrors.minGroupSize}
                onChange={(e) => setForm((f) => ({ ...f, minGroupSize: e.target.value }))}
              />
              <Input
                label="Max group size"
                type="number"
                min={1}
                value={form.maxGroupSize}
                error={fieldErrors.maxGroupSize}
                onChange={(e) => setForm((f) => ({ ...f, maxGroupSize: e.target.value }))}
              />
              <Input
                label="Min user age (years)"
                type="number"
                min={1}
                value={form.minAge}
                error={fieldErrors.minAge}
                onChange={(e) => setForm((f) => ({ ...f, minAge: e.target.value }))}
              />
              <Input
                label="Max user age (years)"
                type="number"
                min={1}
                value={form.maxAge}
                error={fieldErrors.maxAge}
                onChange={(e) => setForm((f) => ({ ...f, maxAge: e.target.value }))}
              />
              <Input
                label="Max image size (MB)"
                type="number"
                min={1}
                value={form.maxImageMb}
                error={fieldErrors.maxImageMb}
                onChange={(e) => setForm((f) => ({ ...f, maxImageMb: e.target.value }))}
              />
              <Input
                label="Max call participants"
                type="number"
                min={1}
                value={form.maxCallUsers}
                error={fieldErrors.maxCallUsers}
                onChange={(e) => setForm((f) => ({ ...f, maxCallUsers: e.target.value }))}
              />
            </div>

            <div className="cu-admin-actions">
              <Button type="submit" variant="primary" loading={saving}>
                Save {scope} rules
              </Button>
              <Button
                type="button"
                variant="secondary"
                disabled={saving}
                onClick={() => void loadScope(scope, scopeId)}
              >
                Reset
              </Button>
            </div>
          </form>
        </Card>
      )}

      {!loading && effectiveRule ? (
        <Card
          title="Effective Resolved Rules Preview"
          subtitle="Resolved with precedence ORG > REGION > GLOBAL."
        >
          <dl className="cu-admin-dl">
            <dt>Group size</dt>
            <dd>
              {effectiveRule.minGroupSize} – {effectiveRule.maxGroupSize} members
            </dd>
            <dt>Age range</dt>
            <dd>
              {effectiveRule.minAge} – {effectiveRule.maxAge} years
            </dd>
            <dt>Max image</dt>
            <dd>{effectiveRule.maxImageMb} MB</dd>
            <dt>Max call users</dt>
            <dd>{effectiveRule.maxCallUsers} participants</dd>
          </dl>
        </Card>
      ) : (
        !loading && (
          <Card>
            <EmptyState
              title="No effective rules loaded"
              description="Enter a valid scope and click Load scope to inspect effective rules."
            />
          </Card>
        )
      )}
    </div>
  );
}
