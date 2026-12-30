'use client';

import * as React from 'react';
import { Copy, KeyRound, Trash2, X } from 'lucide-react';
import {
  describeCronSchedule,
  extractMappableFields,
  getFieldMappingRule,
  getNodeDefinition,
  normalizeTimezone,
  previewSafeExpression,
  resolveMappedValueForField,
  validateNodeConfig,
  type MappableField,
  type NodeFieldSchema,
  type ValidationIssue,
} from '@flowforge/shared';
import type { FlowCanvasNode } from './flow-node';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';

export interface CredentialOption {
  id: string;
  name: string;
  provider: string;
  maskedPreview: string;
  healthStatus?: string;
  lastError?: string | null;
}

const PROVIDER_LABELS: Record<string, string> = {
  google_sheets: 'Google Sheets',
  gmail: 'Gmail',
  github: 'GitHub',
  gemini: 'Google Gemini',
  telegram: 'Telegram',
  http_api: 'HTTP API',
};

export function NodeInspector({
  node,
  credentials,
  upstreamSamples = [],
  nodeIssues = [],
  userTimezone,
  readOnly,
  collapsed = false,
  onClosePanel,
  onChangeLabel,
  onChangeConfig,
  onChangeCredential,
  onRequestConnectCredential,
  onDuplicate,
  onDelete,
}: {
  node: FlowCanvasNode | null;
  credentials: CredentialOption[];
  upstreamSamples?: Array<{ nodeId: string; label: string; nodeType: string; sample: unknown }>;
  nodeIssues?: ValidationIssue[];
  userTimezone?: string;
  readOnly: boolean;
  collapsed?: boolean;
  onClosePanel?: () => void;
  onChangeLabel: (nodeId: string, label: string) => void;
  onChangeConfig: (nodeId: string, nextConfig: Record<string, unknown>) => void;
  onChangeCredential: (nodeId: string, credentialId: string | undefined) => void;
  onRequestConnectCredential?: (nodeId: string, provider: string) => void;
  onDuplicate: (nodeId: string) => void;
  onDelete: (nodeId: string) => void;
}) {
  const [targetFieldName, setTargetFieldName] = React.useState<string>('');
  const [mappingWarning, setMappingWarning] = React.useState<string | null>(null);
  const browserTimezone = React.useMemo(
    () =>
      normalizeTimezone(
        userTimezone ||
          (typeof Intl !== 'undefined'
            ? Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
            : 'UTC'),
      ),
    [userTimezone],
  );

  React.useEffect(() => {
    setTargetFieldName('');
    setMappingWarning(null);
  }, [node?.id]);
  if (collapsed) {
    return null;
  }
  if (!node) {
    return (
      <aside className="hidden w-72 shrink-0 flex-col border-l border-[var(--border)] bg-[var(--surface)] p-5 xl:flex xl:w-80">
        <p className="text-xs font-semibold">Node Inspector</p>
        <p className="mt-2 text-xs leading-relaxed text-[var(--text-muted)]">
          Select a node on the canvas to inspect its ports, edit configuration, or attach workspace
          credentials.
        </p>
      </aside>
    );
  }

  const def = getNodeDefinition(node.data.nodeType);
  const validation = validateNodeConfig(node.data.nodeType, node.data.config);
  const hasNodeError = !validation.success || nodeIssues.some((i) => i.severity === 'error');
  const hasNodeWarning = nodeIssues.some((i) => i.severity === 'warning');
  const matchingCredentials = def?.credentialProvider
    ? credentials.filter((c) => c.provider === def.credentialProvider)
    : credentials;

  const primaryUpstream = upstreamSamples[0];
  const mappableFields = primaryUpstream ? extractMappableFields(primaryUpstream.sample) : [];
  const defaultMapField =
    def?.fields.find((f) => ['valuesJson', 'messageTemplate', 'prompt', 'leftOperand'].includes(f.name))
      ?.name ??
    def?.fields.find((f) => f.type === 'text' || f.type === 'textarea' || f.type === 'json')?.name ??
    '';
  const activeMapTarget = targetFieldName || defaultMapField;
  const activeTargetFieldDef = def?.fields.find((f) => f.name === activeMapTarget);
  const activeFieldRule = getFieldMappingRule(activeMapTarget, activeTargetFieldDef?.type);

  const activeTemplateVal = activeMapTarget ? String(node.data.config[activeMapTarget] ?? '') : '';
  const shouldPreview =
    Boolean(primaryUpstream) &&
    ((activeFieldRule.mode === 'path' && activeTemplateVal.trim().length > 0) ||
      activeTemplateVal.includes('{{'));
  const expressionPreview =
    primaryUpstream && shouldPreview
      ? previewSafeExpression(
          activeTemplateVal,
          primaryUpstream.sample,
          activeFieldRule.mode === 'path' ? 'path' : 'template',
        )
      : null;

  function updateField(fieldName: string, value: unknown) {
    if (!node) return;
    setTargetFieldName(fieldName);
    setMappingWarning(null);
    onChangeConfig(node.id, {
      ...node.data.config,
      [fieldName]: value,
    });
  }

  function handleClickMapField(field: MappableField) {
    if (!node || readOnly || !activeMapTarget) return;
    const resolution = resolveMappedValueForField(
      field,
      activeMapTarget,
      activeTargetFieldDef?.type,
    );
    if (!resolution.ok) {
      setMappingWarning(resolution.reason);
      return;
    }
    setMappingWarning(null);
    const prev = String(node.data.config[activeMapTarget] ?? '');
    const next =
      resolution.mode === 'path' ||
      resolution.mode === 'json_path' ||
      activeMapTarget === 'valuesJson' ||
      prev.trim() === '' ||
      prev.trim() === '{{input}}'
        ? resolution.value
        : `${prev}${prev.endsWith(' ') ? '' : ' '}${resolution.value}`;
    onChangeConfig(node.id, {
      ...node.data.config,
      [activeMapTarget]: next,
    });
  }

  return (
    <aside className="fixed inset-y-14 right-0 z-30 flex w-72 shrink-0 flex-col border-l border-[var(--border)] bg-[var(--surface)] shadow-2xl xl:static xl:z-auto xl:w-80 xl:shadow-none">
      <div className="flex items-center justify-between border-b border-[var(--border)] px-4 py-3">
        <div className="min-w-0">
          <p className="truncate text-xs font-semibold">{def?.name ?? node.data.nodeType}</p>
          <p className="truncate text-[11px] text-[var(--text-muted)]">{node.data.nodeType}</p>
        </div>
        <div className="flex items-center gap-1.5">
          <Badge tone={hasNodeError ? 'rose' : hasNodeWarning ? 'amber' : 'emerald'}>
            {hasNodeError ? 'Invalid' : hasNodeWarning ? 'Needs Setup' : 'Valid'}
          </Badge>
          {onClosePanel && (
            <button
              type="button"
              onClick={onClosePanel}
              aria-label="Close inspector"
              className="rounded p-1 text-[var(--text-muted)] hover:bg-[var(--surface-elevated)] hover:text-[var(--text)]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      <div className="flex-1 space-y-4 overflow-y-auto p-4">
        {def && <p className="text-xs leading-relaxed text-[var(--text-muted)]">{def.description}</p>}

        {/* Node Name */}
        <div className="space-y-1.5">
          <label htmlFor="inspector-node-label" className="block text-xs font-medium text-[var(--text-muted)]">
            Node Name
          </label>
          <input
            id="inspector-node-label"
            disabled={readOnly}
            value={node.data.label}
            onChange={(e) => onChangeLabel(node.id, e.target.value)}
            className="h-8 w-full rounded-md border border-[var(--border)] bg-[var(--surface-elevated)] px-2.5 text-xs focus:border-violet-500 focus:outline-none disabled:opacity-60"
          />
        </div>

        {/* Dynamic Fields */}
        {def?.fields.map((field) => (
          <DynamicField
            key={field.name}
            field={field}
            value={node.data.config[field.name]}
            readOnly={readOnly}
            onFocus={() => {
              setTargetFieldName(field.name);
              setMappingWarning(null);
            }}
            onChange={(val) => updateField(field.name, val)}
          />
        ))}

        {/* Schedule Preview */}
        {node.data.nodeType === 'schedule_trigger' && (
          <div className="space-y-1.5 rounded-md border border-[var(--border)] bg-[var(--surface-elevated)] px-3 py-2 text-[11px] text-[var(--text-muted)]">
            <p>
              {`Schedule Preview: ${describeCronSchedule(
                String(node.data.config.cron ?? '0 8 * * *'),
                normalizeTimezone(String(node.data.config.timezone ?? 'UTC')),
              )}`}
            </p>
            {normalizeTimezone(String(node.data.config.timezone ?? 'UTC')) === 'UTC' &&
              browserTimezone !== 'UTC' &&
              !readOnly && (
                <button
                  type="button"
                  onClick={() => updateField('timezone', browserTimezone)}
                  className="text-[11px] font-medium text-violet-400 hover:underline"
                >
                  {`Switch to local timezone (${browserTimezone})`}
                </button>
              )}
          </div>
        )}

        {/* Intelligent Data Mapping */}
        {primaryUpstream && mappableFields.length > 0 && (
          <div className="space-y-2 border-t border-[var(--border)] pt-3">
            <div className="flex items-center justify-between">
              <p className="text-xs font-medium text-[var(--text-muted)]">
                Upstream Fields ({primaryUpstream.label})
              </p>
              {activeMapTarget && (
                <span className="text-[10px] text-[var(--text-muted)]">
                  Target: {activeMapTarget} ({activeFieldRule.mode})
                </span>
              )}
            </div>
            <div className="flex max-h-32 flex-wrap gap-1 overflow-y-auto">
              {mappableFields.slice(0, 20).map((f) => (
                <button
                  key={f.expression}
                  type="button"
                  disabled={readOnly}
                  onClick={() => handleClickMapField(f)}
                  title={`${f.path || 'input'} (${f.type}) — e.g. ${f.samplePreview}`}
                  className="inline-flex items-center gap-1 rounded border border-[var(--border)] bg-[var(--surface-elevated)] px-1.5 py-0.5 text-[10px] hover:border-violet-500 disabled:opacity-60"
                >
                  <span className="font-mono">{f.path || 'input'}</span>
                  <span className="text-[9px] text-violet-400">{f.type}</span>
                </button>
              ))}
            </div>
            {mappingWarning && (
              <p className="rounded border border-amber-500/30 bg-amber-500/10 px-2 py-1 text-[10px] text-amber-300">
                {mappingWarning}
              </p>
            )}
            {expressionPreview && (
              <div className="rounded border border-[var(--border)] bg-[var(--surface-elevated)] p-2 text-[10px]">
                <p className="font-medium text-[var(--text-muted)]">
                  Live Preview ({expressionPreview.type})
                </p>
                {expressionPreview.error ? (
                  <p className="mt-0.5 text-rose-400">{expressionPreview.error}</p>
                ) : (
                  <p className="mt-0.5 truncate font-mono">
                    {typeof expressionPreview.resolved === 'object'
                      ? JSON.stringify(expressionPreview.resolved)
                      : String(expressionPreview.resolved ?? 'undefined')}
                  </p>
                )}
                {expressionPreview.missingPaths.length > 0 && (
                  <p className="mt-1 text-amber-400">
                    Missing path(s): {expressionPreview.missingPaths.join(', ')}
                  </p>
                )}
              </div>
            )}
          </div>
        )}

        {/* Credential Reference */}
        {def?.credentialProvider && (
          <div className="space-y-1.5 border-t border-[var(--border)] pt-3">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="inspector-credential"
                className="flex items-center gap-1.5 text-xs font-medium text-[var(--text-muted)]"
              >
                <KeyRound className="h-3.5 w-3.5" /> Credential Reference
              </label>
              {!readOnly &&
                onRequestConnectCredential &&
                (!matchingCredentials.some(
                  (c) => !c.healthStatus || c.healthStatus === 'HEALTHY',
                ) ||
                  matchingCredentials.length === 0) && (
                  <button
                    type="button"
                    onClick={() => onRequestConnectCredential(node.id, def.credentialProvider!)}
                    className="rounded border border-violet-500/40 bg-violet-500/10 px-2 py-0.5 text-[11px] font-medium text-violet-300 hover:bg-violet-500/20"
                  >
                    Connect
                  </button>
                )}
            </div>
            <select
              id="inspector-credential"
              disabled={readOnly}
              value={node.data.credentialId ?? ''}
              onChange={(e) => onChangeCredential(node.id, e.target.value || undefined)}
              className="h-8 w-full rounded-md border border-[var(--border)] bg-[var(--surface-elevated)] px-2 text-xs disabled:opacity-60"
            >
              <option value="">
                {node.data.nodeType === 'ai_text_processor' ? 'Default (Server)' : 'None selected'}
              </option>
              {matchingCredentials.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({c.maskedPreview})
                </option>
              ))}
            </select>
            {matchingCredentials.length === 0 && node.data.nodeType !== 'ai_text_processor' && (
              <p className="text-[11px] text-amber-400">
                {`No ${PROVIDER_LABELS[def.credentialProvider] ?? def.credentialProvider.replace('_', ' ')} account connected yet. Click Connect above.`}
              </p>
            )}
            <p className="text-[11px] text-[var(--text-muted)]">
              Only the credential ID is referenced; secrets stay encrypted on the server.
            </p>
          </div>
        )}

        {/* Validation Errors & Setup Issues */}
        {(!validation.success || nodeIssues.length > 0) && (() => {
          const schemaErrors = !validation.success ? validation.errors : [];
          return (
            <div className="space-y-1 rounded-md border border-rose-500/30 bg-rose-500/10 p-3">
              <p className="text-[11px] font-medium text-rose-400">
                {hasNodeError ? 'Configuration Issues' : 'Setup Needed'}
              </p>
              {schemaErrors.map((err) => (
                <p key={err} className="text-[11px] text-rose-300">
                  {`• ${err}`}
                </p>
              ))}
              {nodeIssues
                .filter((issue) => !schemaErrors.some((e) => issue.message.includes(e)))
                .map((issue, idx) => (
                  <p
                    key={`${issue.code}-${idx}`}
                    className={`text-[11px] ${issue.severity === 'error' ? 'text-rose-300' : 'text-amber-300'}`}
                  >
                    {`• ${issue.message}`}
                  </p>
                ))}
            </div>
          );
        })()}

        {/* Ports */}
        {def && (
          <div className="space-y-2 border-t border-[var(--border)] pt-3 text-[11px]">
            <p className="font-medium text-[var(--text-muted)]">Ports</p>
            <div className="grid grid-cols-2 gap-2">
              <div className="rounded border border-[var(--border)] bg-[var(--surface-elevated)] p-2">
                <p className="font-medium">Inputs ({def.inputs.length})</p>
                {def.inputs.length === 0 ? (
                  <p className="text-[var(--text-muted)]">None</p>
                ) : (
                  def.inputs.map((p) => (
                    <p key={p.id} className="text-[var(--text-muted)]">
                      {p.label} ({p.dataType})
                    </p>
                  ))
                )}
              </div>
              <div className="rounded border border-[var(--border)] bg-[var(--surface-elevated)] p-2">
                <p className="font-medium">Outputs ({def.outputs.length})</p>
                {def.outputs.length === 0 ? (
                  <p className="text-[var(--text-muted)]">None</p>
                ) : (
                  def.outputs.map((p) => (
                    <p key={p.id} className="text-[var(--text-muted)]">
                      {p.label} ({p.dataType})
                    </p>
                  ))
                )}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Footer Actions */}
      {!readOnly && (
        <div className="flex items-center justify-between gap-2 border-t border-[var(--border)] p-3">
          <Button variant="outline" size="sm" onClick={() => onDuplicate(node.id)}>
            <Copy className="h-3.5 w-3.5" /> Duplicate
          </Button>
          <Button variant="danger" size="sm" onClick={() => onDelete(node.id)}>
            <Trash2 className="h-3.5 w-3.5" /> Delete
          </Button>
        </div>
      )}
    </aside>
  );
}

function DynamicField({
  field,
  value,
  readOnly,
  onFocus,
  onChange,
}: {
  field: NodeFieldSchema;
  value: unknown;
  readOnly: boolean;
  onFocus?: () => void;
  onChange: (value: unknown) => void;
}) {
  const fieldId = `field-${field.name}`;

  if (field.type === 'boolean') {
    return (
      <label htmlFor={fieldId} className="flex items-center justify-between gap-2 text-xs">
        <span className="font-medium text-[var(--text-muted)]">{field.label}</span>
        <input
          id={fieldId}
          type="checkbox"
          disabled={readOnly}
          checked={Boolean(value)}
          onChange={(e) => onChange(e.target.checked)}
          className="h-4 w-4 rounded border-[var(--border)] accent-violet-600"
        />
      </label>
    );
  }

  if (field.type === 'select') {
    return (
      <div className="space-y-1.5">
        <label htmlFor={fieldId} className="block text-xs font-medium text-[var(--text-muted)]">
          {field.label}
        </label>
        <select
          id={fieldId}
          disabled={readOnly}
          value={String(value ?? field.options?.[0]?.value ?? '')}
          onFocus={onFocus}
          onChange={(e) => onChange(e.target.value)}
          className="h-8 w-full rounded-md border border-[var(--border)] bg-[var(--surface-elevated)] px-2 text-xs disabled:opacity-60"
        >
          {field.options?.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>
      </div>
    );
  }

  if (field.type === 'textarea' || field.type === 'json') {
    return (
      <div className="space-y-1.5">
        <label htmlFor={fieldId} className="block text-xs font-medium text-[var(--text-muted)]">
          {field.label}
        </label>
        <textarea
          id={fieldId}
          rows={3}
          disabled={readOnly}
          placeholder={field.placeholder}
          value={String(value ?? '')}
          onFocus={onFocus}
          onChange={(e) => onChange(e.target.value)}
          className="w-full rounded-md border border-[var(--border)] bg-[var(--surface-elevated)] p-2 font-mono text-[11px] focus:border-violet-500 focus:outline-none disabled:opacity-60"
        />
        {field.helperText && (
          <p className="text-[11px] text-[var(--text-muted)]">{field.helperText}</p>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-1.5">
      <label htmlFor={fieldId} className="block text-xs font-medium text-[var(--text-muted)]">
        {field.label}
      </label>
      <input
        id={fieldId}
        type={field.type === 'number' ? 'number' : 'text'}
        min={field.min}
        max={field.max}
        disabled={readOnly}
        placeholder={field.placeholder}
        value={String(value ?? '')}
        onFocus={onFocus}
        onChange={(e) =>
          onChange(field.type === 'number' ? Number(e.target.value) : e.target.value)
        }
        className="h-8 w-full rounded-md border border-[var(--border)] bg-[var(--surface-elevated)] px-2.5 text-xs focus:border-violet-500 focus:outline-none disabled:opacity-60"
      />
      {field.helperText && (
        <p className="text-[11px] text-[var(--text-muted)]">{field.helperText}</p>
      )}
    </div>
  );
}
