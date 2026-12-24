import { useCallback, useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  Input,
  Table,
  useToast,
  type TableColumn,
} from '../../components/ui/index.ts';
import { formatAdminApiError } from './adminClient.ts';
import {
  findRuleRow,
  formatRuleValue,
  MAX_SCOPE_ID_LENGTH,
  resolveEffectiveRules,
  sortRuleRows,
  toRuleForm,
  validateRuleForm,
  type RuleFieldSpec,
  type RuleForm,
  type RuleFormErrors,
  type RuleValues,
  type ServiceRulesConfig,
} from './serviceRules.ts';
import type { RuleScope, ServiceRuleRowBase, ServiceRulesListDto } from './types.ts';
import './admin.css';

export interface AdminServiceRulesSectionProps<
  K extends string,
  T extends ServiceRuleRowBase & RuleValues<K>,
> {
  config: ServiceRulesConfig<K>;
  requireLoadedRules?: boolean;
  loadRules: () => Promise<ServiceRulesListDto<T>>;
  saveRules: (scope: RuleScope, scopeId: string, values: RuleValues<K>) => Promise<T>;
}

const SCOPE_TONE: Record<RuleScope, 'accent' | 'warning' | 'success'> = {
  GLOBAL: 'accent',
  REGION: 'warning',
  ORG: 'success',
};

/** Stored rows plus an editor and a resolved preview, for one service's scoped rules. */
export function AdminServiceRulesSection<
  K extends string,
  T extends ServiceRuleRowBase & RuleValues<K>,
>({ config, loadRules, saveRules, requireLoadedRules }: AdminServiceRulesSectionProps<K, T>) {
  const scopeSelectId = useId();
  const editorId = useId();
  const { showToast } = useToast();

  const [rows, setRows] = useState<T[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);

  const [scope, setScope] = useState<RuleScope>('GLOBAL');
  const [scopeId, setScopeId] = useState('');
  const [form, setForm] = useState<RuleForm<K>>(() => toRuleForm(config.fields, config.defaults));
  const [formErrors, setFormErrors] = useState<RuleFormErrors<K>>({});
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  /** Once the admin edits, a reload must not overwrite the editor with the GLOBAL row. */
  const editorTouched = useRef(false);

  const [previewRegion, setPreviewRegion] = useState('');
  const [previewOrg, setPreviewOrg] = useState('');

  useEffect(() => {
    let cancelled = false;
    loadRules()
      .then((res) => {
        if (cancelled) return;
        const sorted = sortRuleRows(res.items);
        setRows(sorted);
        setLoadError(null);
        // Until the admin starts editing, the editor shows the stored GLOBAL row.
        if (!editorTouched.current) {
          const global = findRuleRow(sorted, 'GLOBAL', '');
          setForm(toRuleForm(config.fields, global ?? config.defaults));
        }
      })
      .catch((err) => {
        if (!cancelled) setLoadError(formatAdminApiError(err, `Could not load ${config.noun.toLowerCase()} rules.`));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [loadRules, config, reloadNonce]);

  const reload = useCallback(() => {
    setLoading(true);
    setLoadError(null);
    setReloadNonce((n) => n + 1);
  }, []);

  const existing = findRuleRow(rows, scope, scopeId);
  const resolved = useMemo(
    () => resolveEffectiveRules<K, T>(config, rows, { regionCode: previewRegion, orgId: previewOrg }),
    [config, rows, previewRegion, previewOrg],
  );

  function startEditing(row: T) {
    setScope(row.scope);
    setScopeId(row.scope === 'GLOBAL' ? '' : row.scopeId);
    setForm(toRuleForm(config.fields, row));
    setFormErrors({});
    setSaveError(null);
    editorTouched.current = true;
    document.getElementById(editorId)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function startNewOverride(nextScope: RuleScope) {
    setScope(nextScope);
    setScopeId('');
    setForm(
      toRuleForm(
        config.fields,
        nextScope === 'GLOBAL' ? (findRuleRow(rows, 'GLOBAL', '') ?? config.defaults) : null,
      ),
    );
    setFormErrors({});
    setSaveError(null);
    editorTouched.current = nextScope !== 'GLOBAL';
  }

  function loadStoredIntoEditor() {
    if (existing) {
      setForm(toRuleForm(config.fields, existing));
      setFormErrors({});
    }
  }

  const unavailable = requireLoadedRules && (loading || !!loadError);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (unavailable || saving) return;
    setSaveError(null);
    const result = validateRuleForm(config.fields, scope, scopeId, form);
    setFormErrors(result.errors);
    if (!result.ok) {
      return;
    }

    setSaving(true);
    try {
      const saved = await saveRules(scope, scopeId.trim(), result.values);
      setRows((prev) =>
        sortRuleRows([
          ...prev.filter((row) => !(row.scope === saved.scope && row.scopeId === saved.scopeId)),
          saved,
        ]),
      );
      setForm(toRuleForm(config.fields, saved));
      editorTouched.current = true;
      showToast({
        tone: 'success',
        title: `${config.noun} rules saved`,
        message:
          saved.scope === 'GLOBAL'
            ? 'GLOBAL defaults updated. New requests use them right away.'
            : `${saved.scope} ${saved.scopeId} override saved.`,
      });
    } catch (err) {
      setSaveError(formatAdminApiError(err, `Unable to save ${config.noun.toLowerCase()} rules.`));
    } finally {
      setSaving(false);
    }
  }

  const columns: TableColumn<T>[] = [
    {
      key: 'scope',
      header: 'Scope',
      render: (row) => (
        <div className="cu-admin-scope-cell">
          <Badge tone={SCOPE_TONE[row.scope]}>{row.scope}</Badge>
          {row.scope !== 'GLOBAL' && (
            <span className="cu-admin-mono cu-admin-scope-id" title={row.scopeId}>
              {row.scopeId}
            </span>
          )}
        </div>
      ),
    },
    ...config.fields.map<TableColumn<T>>((field) => ({
      key: field.key,
      header: <span title={`${field.label} (${field.code})`}>{field.shortLabel ?? field.label}</span>,
      render: (row) => <RuleValueText field={field} value={row[field.key]} />,
    })),
    {
      key: 'updated',
      header: 'Updated',
      render: (row) => (
        <span className="cu-admin-muted cu-admin-nowrap" title={formatDateTime(row.updatedAt)}>
          {formatShortDateTime(row.updatedAt)}
        </span>
      ),
    },
    {
      key: 'actions',
      header: 'Actions',
      align: 'right',
      render: (row) => (
        <Button variant="secondary" size="sm" onClick={() => startEditing(row)}>
          Edit
        </Button>
      ),
    },
  ];

  return (
    <div className="cu-admin-content">
      <Card
        title={config.title}
        subtitle={config.subtitle}
        actions={
          <div className="cu-admin-actions">
            <Badge tone="neutral">{rows.length} stored</Badge>
            <Button variant="secondary" size="sm" onClick={reload} disabled={loading}>
              Refresh
            </Button>
          </div>
        }
      >
        <div className="cu-admin-rule-legend">
          {config.fields.map((field) => (
            <div key={field.key} className="cu-admin-rule-legend-item">
              <span className="cu-admin-rule-code">{field.code}</span>
              <span>
                <strong>{field.label}.</strong> {field.help}
              </span>
            </div>
          ))}
        </div>
      </Card>

      {loading && (
        <Card aria-busy="true" aria-label={`Loading ${config.noun.toLowerCase()} rules`}>
          <div className="cu-admin-skeleton cu-admin-skeleton-line" />
          <div className="cu-admin-skeleton cu-admin-skeleton-line" />
          <div className="cu-admin-skeleton cu-admin-skeleton-line cu-admin-skeleton-short" />
        </Card>
      )}

      {!loading && loadError && (
        <Alert
          tone="danger"
          title={`Could not load ${config.noun.toLowerCase()} rules`}
          actions={
            <Button variant="secondary" size="sm" onClick={reload}>
              Retry
            </Button>
          }
        >
          {loadError}
        </Alert>
      )}

      {!loading && !loadError && rows.length === 0 && (
        <Card>
          <EmptyState
            title="No rules stored"
            description={`The service is using its built-in defaults. Save GLOBAL rules below to store them.`}
          />
        </Card>
      )}

      {!loading && !loadError && rows.length > 0 && (
        <>
          <div className="cu-admin-desktop-table">
            <Table
              columns={columns}
              rows={rows}
              rowKey={(row) => row.id}
              caption={`Stored ${config.noun.toLowerCase()} rules`}
            />
          </div>
          <div className="cu-admin-mobile-list" aria-label={`Stored ${config.noun.toLowerCase()} rules`}>
            {rows.map((row) => (
              <div key={row.id} className="cu-admin-mobile-card">
                <div className="cu-admin-mobile-head">
                  <div className="cu-admin-scope-cell">
                    <Badge tone={SCOPE_TONE[row.scope]}>{row.scope}</Badge>
                    {row.scope !== 'GLOBAL' && (
                      <span className="cu-admin-mono cu-admin-scope-id" title={row.scopeId}>
                        {row.scopeId}
                      </span>
                    )}
                  </div>
                  <Button variant="secondary" size="sm" onClick={() => startEditing(row)}>
                    Edit
                  </Button>
                </div>
                <dl className="cu-admin-dl">
                  {config.fields.map((field) => (
                    <RuleDlRow key={field.key} field={field} value={row[field.key]} />
                  ))}
                </dl>
                <div className="cu-admin-mobile-meta">Updated {formatDateTime(row.updatedAt)}</div>
              </div>
            ))}
          </div>
        </>
      )}

      <Card
        id={editorId}
        title={
          scope === 'GLOBAL'
            ? `Edit GLOBAL ${config.noun.toLowerCase()} rules`
            : `${existing ? 'Edit' : 'New'} ${scope} override`
        }
        subtitle={
          scope === 'GLOBAL'
            ? 'Every rule is required at GLOBAL scope.'
            : 'Saving replaces the whole override: a blank field inherits from the wider scope.'
        }
        actions={
          <div className="cu-admin-actions">
            <Button variant="ghost" size="sm" onClick={() => startNewOverride('REGION')}>
              + Region override
            </Button>
            <Button variant="ghost" size="sm" onClick={() => startNewOverride('ORG')}>
              + Org override
            </Button>
          </div>
        }
      >
        <form className="cu-admin-content" onSubmit={handleSubmit} noValidate>
          <div className="cu-admin-toolbar">
            <div className="cu-admin-select-wrap">
              <label className="cu-field-label" htmlFor={scopeSelectId}>
                Scope
              </label>
              <select
                id={scopeSelectId}
                className="cu-admin-select"
                value={scope}
                onChange={(e) => startNewOverride(e.target.value as RuleScope)}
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
                  placeholder={scope === 'REGION' ? 'e.g. IN-KL' : 'e.g. college-a'}
                  value={scopeId}
                  maxLength={MAX_SCOPE_ID_LENGTH}
                  error={formErrors.scopeId}
                  hint="Matched exactly, including case."
                  onChange={(e) => {
                    setScopeId(e.target.value);
                    setFormErrors((prev) => ({ ...prev, scopeId: undefined }));
                  }}
                />
              </div>
            )}
            {scope !== 'GLOBAL' && existing && (
              <div className="cu-admin-actions">
                <Badge tone="warning">Replaces stored override</Badge>
                <Button type="button" variant="secondary" size="sm" onClick={loadStoredIntoEditor}>
                  Load stored values
                </Button>
              </div>
            )}
          </div>

          <div className="cu-admin-rules-grid">
            {config.fields.map((field) => (
              <RuleFieldInput
                key={field.key}
                field={field}
                value={form[field.key]}
                error={formErrors[field.key]}
                allowInherit={scope !== 'GLOBAL'}
                onChange={(next) => {
                  setForm((prev) => ({ ...prev, [field.key]: next }));
                  setFormErrors((prev) => ({ ...prev, [field.key]: undefined, form: undefined }));
                  editorTouched.current = true;
                }}
              />
            ))}
          </div>

          {formErrors.form && (
            <Alert tone="warning" title="Nothing to save">
              {formErrors.form}
            </Alert>
          )}
          {saveError && (
            <Alert tone="danger" title="Could not save" onDismiss={() => setSaveError(null)}>
              {saveError}
            </Alert>
          )}

          <div className="cu-admin-actions">
            <Button type="submit" variant="primary" loading={saving} disabled={unavailable}>
              Save {scope} {config.noun.toLowerCase()} rules
            </Button>
            <Button
              type="button"
              variant="secondary"
              disabled={saving}
              onClick={() => startNewOverride(scope)}
            >
              Reset
            </Button>
          </div>
        </form>
      </Card>

      <Card
        title="Effective rules preview"
        subtitle="What a user in this region and organization gets, resolved from the stored rules above."
      >
        <div className="cu-admin-content">
          <div className="cu-admin-toolbar">
            <div className="cu-admin-search">
              <Input
                label="User region"
                placeholder="e.g. IN-KL"
                value={previewRegion}
                onChange={(e) => setPreviewRegion(e.target.value)}
              />
            </div>
            <div className="cu-admin-search">
              <Input
                label="User organization"
                placeholder="Leave blank for none"
                value={previewOrg}
                onChange={(e) => setPreviewOrg(e.target.value)}
              />
            </div>
          </div>
          <dl className="cu-admin-dl cu-admin-dl-wide" aria-label="Effective rules">
            {resolved.map((rule) => {
              const field = config.fields.find((f) => f.key === rule.key)!;
              return (
                <div key={rule.key} className="cu-admin-dl-row">
                  <dt>
                    {field.label} <span className="cu-admin-rule-code">{field.code}</span>
                  </dt>
                  <dd>
                    <span className="cu-admin-effective-value">{formatRuleValue(field, rule.value)}</span>{' '}
                    <Badge tone={rule.source === 'DEFAULT' ? 'neutral' : SCOPE_TONE[rule.source]}>
                      {rule.source === 'DEFAULT'
                        ? 'built-in default'
                        : rule.sourceId
                          ? `${rule.source} ${rule.sourceId}`
                          : rule.source}
                    </Badge>
                  </dd>
                </div>
              );
            })}
          </dl>
        </div>
      </Card>
    </div>
  );
}

function RuleValueText<K extends string>({ field, value }: { field: RuleFieldSpec<K>; value: unknown }) {
  const v = (value ?? null) as boolean | number | null;
  if (v === null) {
    return <span className="cu-admin-muted">Inherits</span>;
  }
  if (field.kind === 'boolean') {
    return <Badge tone={v ? 'success' : 'danger'}>{formatRuleValue(field, v)}</Badge>;
  }
  return <span>{formatRuleValue(field, v)}</span>;
}

function RuleDlRow<K extends string>({ field, value }: { field: RuleFieldSpec<K>; value: unknown }) {
  return (
    <>
      <dt>{field.label}</dt>
      <dd>
        <RuleValueText field={field} value={value} />
      </dd>
    </>
  );
}

interface RuleFieldInputProps<K extends string> {
  field: RuleFieldSpec<K>;
  value: string;
  error?: string;
  allowInherit: boolean;
  onChange: (next: string) => void;
}

function RuleFieldInput<K extends string>({
  field,
  value,
  error,
  allowInherit,
  onChange,
}: RuleFieldInputProps<K>) {
  const selectId = useId();
  const label = `${field.label} (${field.code})`;

  if (field.kind === 'integer') {
    return (
      <Input
        label={label}
        type="number"
        inputMode="numeric"
        min={field.min}
        max={field.max}
        step={1}
        placeholder={allowInherit ? 'Inherit' : undefined}
        value={value}
        error={error}
        hint={`${field.help} ${
          field.max === undefined ? 'Minimum' : 'From'
        } ${field.min ?? 0}${field.max === undefined ? '' : ` to ${field.max}`}${field.unit ? ` ${field.unit}` : ''}.`}
        onChange={(e) => onChange(e.target.value)}
      />
    );
  }

  return (
    <div className="cu-field">
      <label className="cu-field-label" htmlFor={selectId}>
        {label}
      </label>
      <select
        id={selectId}
        className="cu-admin-select"
        value={value}
        aria-invalid={Boolean(error) || undefined}
        onChange={(e) => onChange(e.target.value)}
      >
        {(allowInherit || value === '') && <option value="">{allowInherit ? 'Inherit' : 'Choose…'}</option>}
        <option value="true">{field.trueLabel ?? 'On'}</option>
        <option value="false">{field.falseLabel ?? 'Off'}</option>
      </select>
      {error ? (
        <span className="cu-field-error" role="alert">
          {error}
        </span>
      ) : (
        <span className="cu-field-hint">{field.help}</span>
      )}
    </div>
  );
}

/** "Dec 23, 1:15 PM": short enough for a table cell; the full date is in the title. */
function formatShortDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const date = new Date(iso);
  return Number.isNaN(date.getTime())
    ? '—'
    : date.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString();
}
