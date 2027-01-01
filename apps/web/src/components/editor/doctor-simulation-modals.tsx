'use client';

import * as React from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  FlaskConical,
  Languages,
  ShieldAlert,
  Sparkles,
  Stethoscope,
  XCircle,
} from 'lucide-react';
import type { DiagnosticFinding, WorkflowDiagnosticReport, WorkflowGraph } from '@flowforge/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';

export interface SimulationNodeOutput {
  nodeId: string;
  nodeType: string;
  label: string;
  status: 'SUCCESS' | 'FAILED' | 'SKIPPED';
  durationMs: number;
  sideEffectPrevented?: string;
  input: unknown;
  output: unknown;
  errorMessage?: string;
  warnings: string[];
}

export interface SimulationReport {
  isSimulation: true;
  status: 'SUCCESS' | 'FAILED';
  durationMs: number;
  expectedRecordCount: number | null;
  recordMetrics?: {
    generated: number | null;
    processed: number | null;
    wouldWrite: number | null;
    mockReadback: number | null;
  };
  validationFailures: string[];
  estimatedDurationMs: number;
  actualApiCalls?: number;
  estimatedApiCalls: number;
  estimatedAiTokens: number;
  warnings?: string[];
  emptyPayloadWarning?: string;
  nodeResults: SimulationNodeOutput[];
}

export interface RepairProposal {
  graph: WorkflowGraph;
  explanation: string;
  changeSummary: string[];
  diff: {
    addedNodes: string[];
    removedNodes: string[];
    modifiedNodes: string[];
    addedEdges: number;
    removedEdges: number;
  };
}

export interface ExplainerReport {
  language: 'en' | 'hi' | 'bn';
  summary: string;
  steps: Array<{ nodeId: string; label: string; nodeType: string; description: string }>;
  costEstimate: {
    complexity: 'low' | 'medium' | 'high';
    estimatedApiRequests: number;
    estimatedAiTokens: { inputTokens: number; outputTokens: number; totalTokens: number };
    estimatedCostUsd: number;
    isEstimate: true;
    unavailablePricingProviders: string[];
    note: string;
  };
}

function severityTone(sev: DiagnosticFinding['severity']) {
  if (sev === 'critical' || sev === 'error') return 'rose' as const;
  if (sev === 'warning') return 'amber' as const;
  return 'violet' as const;
}

export function SimulationModal({
  open,
  onClose,
  loading,
  simulation,
  onRerun,
}: {
  open: boolean;
  onClose: () => void;
  loading: boolean;
  simulation: SimulationReport | null;
  onRerun: () => void;
}) {
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Workflow Simulator (Dry-Run)"
      description="Safely previews node-by-node data flow without sending emails, messages, or writing to Google Sheets."
    >
      {loading ? (
        <div className="py-8 text-center text-xs text-[var(--text-muted)]">
          Running deterministic dry-run simulation...
        </div>
      ) : !simulation ? (
        <div className="py-6 text-center text-xs text-[var(--text-muted)]">
          Click Simulate to preview workflow execution.
        </div>
      ) : (
        <div className="max-h-[70vh] space-y-4 overflow-y-auto pr-1">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--border)] bg-[var(--surface-elevated)] p-3">
            <div className="flex items-center gap-2">
              <FlaskConical className="h-4 w-4 text-violet-400" />
              <Badge tone="amber">SIMULATION (NO SIDE EFFECTS)</Badge>
              <Badge
                tone={
                  simulation.status !== 'SUCCESS'
                    ? 'rose'
                    : simulation.emptyPayloadWarning || (simulation.warnings?.length ?? 0) > 0
                      ? 'amber'
                      : 'emerald'
                }
              >
                {simulation.status === 'SUCCESS' &&
                (simulation.emptyPayloadWarning || (simulation.warnings?.length ?? 0) > 0)
                  ? 'SUCCESS (WITH WARNINGS)'
                  : simulation.status}
              </Badge>
            </div>
            <div className="flex flex-wrap gap-3 text-[11px] text-[var(--text-muted)]">
              <span>{`Records: ${simulation.expectedRecordCount ?? 'N/A'}`}</span>
              {simulation.recordMetrics && (
                <span>
                  {`(Gen: ${simulation.recordMetrics.generated ?? '-'} • Proc: ${simulation.recordMetrics.processed ?? '-'} • Write: ${simulation.recordMetrics.wouldWrite ?? '-'} • Readback: ${simulation.recordMetrics.mockReadback ?? '-'})`}
                </span>
              )}
              <span>{`Est. Duration: ${simulation.estimatedDurationMs} ms`}</span>
              <span>
                {`Actual API Calls: ${simulation.actualApiCalls ?? 0} (Est. Live: ${simulation.estimatedApiCalls})`}
              </span>
              <span>{`Est. AI Tokens: ${simulation.estimatedAiTokens}`}</span>
            </div>
          </div>

          {(simulation.emptyPayloadWarning || (simulation.warnings && simulation.warnings.length > 0)) && (
            <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200">
              <p className="font-semibold">Dry-Run Warnings</p>
              <ul className="mt-1 list-disc space-y-0.5 pl-4">
                {simulation.emptyPayloadWarning && <li>{simulation.emptyPayloadWarning}</li>}
                {(simulation.warnings ?? [])
                  .filter((w) => w !== simulation.emptyPayloadWarning)
                  .map((w, i) => (
                    <li key={i}>{w}</li>
                  ))}
              </ul>
            </div>
          )}

          {simulation.validationFailures.length > 0 && (
            <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-300">
              <p className="font-semibold">Validation Failures Detected</p>
              <ul className="mt-1 list-disc space-y-0.5 pl-4">
                {simulation.validationFailures.map((err, i) => (
                  <li key={i}>{err}</li>
                ))}
              </ul>
            </div>
          )}

          <div className="space-y-2">
            {simulation.nodeResults.map((nr) => (
              <div
                key={nr.nodeId}
                className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-3 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    {nr.status === 'SUCCESS' ? (
                      <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                    ) : nr.status === 'FAILED' ? (
                      <XCircle className="h-3.5 w-3.5 text-rose-400" />
                    ) : (
                      <AlertTriangle className="h-3.5 w-3.5 text-zinc-400" />
                    )}
                    <span className="font-semibold">{nr.label}</span>
                    <span className="text-[11px] text-[var(--text-muted)]">({nr.nodeType})</span>
                  </div>
                  <div className="flex items-center gap-2">
                    {nr.sideEffectPrevented && (
                      <Badge tone="violet">Blocked: {nr.sideEffectPrevented}</Badge>
                    )}
                    <span className="text-[11px] text-[var(--text-muted)]">{nr.durationMs} ms</span>
                  </div>
                </div>
                {nr.errorMessage && (
                  <p className="mt-1.5 text-[11px] text-rose-400">{nr.errorMessage}</p>
                )}
                {nr.warnings.map((w, idx) => (
                  <p key={idx} className="mt-1 text-[11px] text-amber-400">
                    {w}
                  </p>
                ))}
                <details className="mt-2">
                  <summary className="cursor-pointer text-[11px] text-[var(--text-muted)] hover:text-[var(--text)]">
                    Inspect simulated input &amp; output
                  </summary>
                  <div className="mt-2 grid gap-2 sm:grid-cols-2">
                    <pre className="max-h-36 overflow-auto rounded bg-[var(--surface-elevated)] p-2 text-[10px]">
                      {JSON.stringify(nr.input, null, 2)}
                    </pre>
                    <pre className="max-h-36 overflow-auto rounded bg-[var(--surface-elevated)] p-2 text-[10px]">
                      {JSON.stringify(nr.output, null, 2)}
                    </pre>
                  </div>
                </details>
              </div>
            ))}
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" size="sm" onClick={onRerun}>
              Re-run Simulation
            </Button>
            <Button size="sm" onClick={onClose}>
              Close
            </Button>
          </div>
        </div>
      )}
    </Dialog>
  );
}

export function DoctorModal({
  open,
  onClose,
  loading,
  report,
  explainer,
  explainerLang,
  onChangeExplainerLang,
  privacyMode,
  repairLoading,
  repairProposal,
  repairError,
  onRequestRepair,
  onApplyRepair,
  onApplyCredentialFix,
}: {
  open: boolean;
  onClose: () => void;
  loading: boolean;
  report: WorkflowDiagnosticReport | null;
  explainer: ExplainerReport | null;
  explainerLang: 'en' | 'hi' | 'bn';
  onChangeExplainerLang: (lang: 'en' | 'hi' | 'bn') => void;
  privacyMode: boolean;
  repairLoading: boolean;
  repairProposal: RepairProposal | null;
  repairError: string | null;
  onRequestRepair: (privacyConsent: boolean) => void;
  onApplyRepair: (graph: WorkflowGraph) => void;
  onApplyCredentialFix?: (nodeId: string, credentialId: string) => Promise<void> | void;
}) {
  const [tab, setTab] = React.useState<'doctor' | 'explainer'>('doctor');
  const [privacyConsent, setPrivacyConsent] = React.useState(false);
  const [selectedCredByNode, setSelectedCredByNode] = React.useState<Record<string, string>>({});
  const [applyingCredNode, setApplyingCredNode] = React.useState<string | null>(null);

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Workflow Doctor & Cost Estimator"
      description="Static + runtime diagnostics, redacted AI repair proposals with diff preview, and multilingual cost estimation."
    >
      <div className="mb-3 flex items-center gap-2 border-b border-[var(--border)] pb-2">
        <button
          type="button"
          onClick={() => setTab('doctor')}
          className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium ${
            tab === 'doctor'
              ? 'bg-[var(--accent)] text-white'
              : 'text-[var(--text-muted)] hover:bg-[var(--surface-elevated)]'
          }`}
        >
          <Stethoscope className="h-3.5 w-3.5" /> Doctor ({report?.findings.length ?? 0})
        </button>
        <button
          type="button"
          onClick={() => setTab('explainer')}
          className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium ${
            tab === 'explainer'
              ? 'bg-[var(--accent)] text-white'
              : 'text-[var(--text-muted)] hover:bg-[var(--surface-elevated)]'
          }`}
        >
          <Languages className="h-3.5 w-3.5" /> Explainer &amp; Cost
        </button>
      </div>

      {loading ? (
        <div className="py-8 text-center text-xs text-[var(--text-muted)]">
          Inspecting workflow health and diagnostics...
        </div>
      ) : tab === 'doctor' ? (
        <div className="max-h-[68vh] space-y-4 overflow-y-auto pr-1">
          {report && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--border)] bg-[var(--surface-elevated)] p-3">
              <div className="flex items-center gap-2">
                <Activity className="h-4 w-4 text-violet-400" />
                <span className="text-xs font-semibold">{`Health Score: ${report.healthScore}/100`}</span>
                <Badge
                  tone={
                    report.status === 'healthy'
                      ? 'emerald'
                      : report.status === 'warnings'
                        ? 'amber'
                        : 'rose'
                  }
                >
                  {report.status.toUpperCase()}
                </Badge>
              </div>
              <div className="flex gap-2 text-[11px] text-[var(--text-muted)]">
                <span>Critical: {report.summary.critical}</span>
                <span>Errors: {report.summary.error}</span>
                <span>Warnings: {report.summary.warning}</span>
              </div>
            </div>
          )}

          {report && report.findings.length === 0 ? (
            <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-4 text-xs text-emerald-300">
              No configuration, mapping, credential, or runtime issues detected.
            </div>
          ) : (
            <div className="space-y-2">
              {report?.findings.map((f) => (
                <div
                  key={f.id}
                  className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-3 text-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Badge tone={severityTone(f.severity)}>{f.severity}</Badge>
                      <span className="font-semibold">{f.code}</span>
                      {f.affectedNodeLabel && (
                        <span className="text-[11px] text-[var(--text-muted)]">
                          {`Node: ${f.affectedNodeLabel}`}
                        </span>
                      )}
                    </div>
                    <Badge tone="neutral">{f.category}</Badge>
                  </div>
                  <p className="mt-1.5 text-[var(--text)]">{f.rootCause}</p>
                  {f.expectedCount !== undefined && f.actualCount !== undefined && (
                    <p className="mt-1 text-[11px] font-medium text-amber-400">
                      Expected Count: {f.expectedCount} • Actual Count: {f.actualCount}
                    </p>
                  )}
                  <p className="mt-1 font-mono text-[10px] text-[var(--text-muted)]">
                    Evidence: {f.evidence}
                  </p>
                  <p className="mt-1 text-[11px] text-emerald-400">
                    Fix: {f.recommendedSolution}
                  </p>
                  {f.credentialFix && f.credentialFix.options.length > 0 && onApplyCredentialFix && (
                    <div className="mt-2 flex flex-wrap items-center gap-2 rounded-md border border-[var(--border)] bg-[var(--surface-elevated)] p-2">
                      <select
                        aria-label={`Select credential for ${f.affectedNodeLabel ?? f.credentialFix.nodeId}`}
                        value={
                          selectedCredByNode[f.credentialFix.nodeId] ??
                          f.credentialFix.options.find((o) => o.healthStatus === 'HEALTHY')?.id ??
                          f.credentialFix.options[0]?.id ??
                          ''
                        }
                        onChange={(e) => {
                          const nodeId = f.credentialFix!.nodeId;
                          const val = e.target.value;
                          setSelectedCredByNode((prev) => ({ ...prev, [nodeId]: val }));
                        }}
                        className="h-7 flex-1 min-w-[160px] rounded border border-[var(--border)] bg-[var(--surface)] px-2 text-[11px] text-[var(--text)]"
                      >
                        {f.credentialFix.options.map((opt) => (
                          <option key={opt.id} value={opt.id}>
                            {opt.name} ({opt.healthStatus})
                          </option>
                        ))}
                      </select>
                      <Button
                        size="sm"
                        disabled={applyingCredNode === f.credentialFix.nodeId}
                        onClick={async () => {
                          const fix = f.credentialFix!;
                          const chosen =
                            selectedCredByNode[fix.nodeId] ??
                            fix.options.find((o) => o.healthStatus === 'HEALTHY')?.id ??
                            fix.options[0]?.id;
                          if (!chosen) return;
                          setApplyingCredNode(fix.nodeId);
                          try {
                            await onApplyCredentialFix(fix.nodeId, chosen);
                          } finally {
                            setApplyingCredNode(null);
                          }
                        }}
                      >
                        {applyingCredNode === f.credentialFix.nodeId
                          ? 'Applying...'
                          : 'Apply Credential'}
                      </Button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}

          {/* AI Repair Section */}
          <div className="space-y-2 rounded-lg border border-[var(--border)] bg-[var(--surface-elevated)] p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold">
                <Sparkles className="h-3.5 w-3.5 text-violet-400" />
                AI-Assisted Repair (Redacted)
              </div>
              <Button
                size="sm"
                variant="secondary"
                disabled={repairLoading || (privacyMode && !privacyConsent)}
                onClick={() => onRequestRepair(privacyConsent)}
              >
                {repairLoading ? 'Generating Repair...' : 'Generate AI Repair'}
              </Button>
            </div>

            {privacyMode && (
              <label className="flex items-start gap-2 rounded border border-amber-500/30 bg-amber-500/10 p-2 text-[11px] text-amber-300">
                <input
                  type="checkbox"
                  checked={privacyConsent}
                  onChange={(e) => setPrivacyConsent(e.target.checked)}
                  className="mt-0.5"
                />
                <span>
                  <ShieldAlert className="mr-1 inline h-3.5 w-3.5" />
                  Privacy Mode is enabled. Check to explicitly approve sending redacted workflow
                  structure (no secrets/tokens) to Gemini for repair.
                </span>
              </label>
            )}

            {repairError && <p className="text-xs text-rose-400">{repairError}</p>}

            {repairProposal && (
              <div className="space-y-2 rounded border border-violet-500/30 bg-[var(--surface)] p-3 text-xs">
                <p className="font-semibold text-violet-300">Proposed Repair Diff Preview</p>
                <p className="text-[var(--text-muted)]">{repairProposal.explanation}</p>
                <div className="flex flex-wrap gap-2 text-[11px]">
                  <Badge tone="emerald">+{repairProposal.diff.addedNodes.length} added</Badge>
                  <Badge tone="amber">~{repairProposal.diff.modifiedNodes.length} modified</Badge>
                  <Badge tone="rose">-{repairProposal.diff.removedNodes.length} removed</Badge>
                </div>
                {repairProposal.changeSummary.length > 0 && (
                  <ul className="list-disc space-y-0.5 pl-4 text-[11px] text-[var(--text-muted)]">
                    {repairProposal.changeSummary.map((c, idx) => (
                      <li key={idx}>{c}</li>
                    ))}
                  </ul>
                )}
                <div className="flex justify-end pt-1">
                  <Button size="sm" onClick={() => onApplyRepair(repairProposal.graph)}>
                    Approve &amp; Apply Repair
                  </Button>
                </div>
              </div>
            )}
          </div>
        </div>
      ) : (
        <div className="max-h-[68vh] space-y-4 overflow-y-auto pr-1 text-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold">Language</span>
            <div className="flex gap-1">
              {(['en', 'hi', 'bn'] as const).map((lang) => (
                <button
                  key={lang}
                  type="button"
                  onClick={() => onChangeExplainerLang(lang)}
                  className={`rounded px-2.5 py-1 text-[11px] font-medium ${
                    explainerLang === lang
                      ? 'bg-[var(--accent)] text-white'
                      : 'border border-[var(--border)] text-[var(--text-muted)]'
                  }`}
                >
                  {lang === 'en' ? 'English' : lang === 'hi' ? 'हिन्दी' : 'বাংলা'}
                </button>
              ))}
            </div>
          </div>

          {explainer && (
            <>
              <div className="rounded-lg border border-[var(--border)] bg-[var(--surface-elevated)] p-3">
                <p className="leading-relaxed">{explainer.summary}</p>
              </div>

              <div className="grid gap-2 sm:grid-cols-3">
                <div className="rounded-lg border border-[var(--border)] p-2.5">
                  <p className="text-[11px] text-[var(--text-muted)]">Complexity</p>
                  <p className="mt-0.5 font-semibold uppercase">
                    {explainer.costEstimate.complexity}
                  </p>
                </div>
                <div className="rounded-lg border border-[var(--border)] p-2.5">
                  <p className="text-[11px] text-[var(--text-muted)]">Est. API Requests / Run</p>
                  <p className="mt-0.5 font-semibold">{explainer.costEstimate.estimatedApiRequests}</p>
                </div>
                <div className="rounded-lg border border-[var(--border)] p-2.5">
                  <p className="text-[11px] text-[var(--text-muted)]">
                    Est. AI Cost (Estimate)
                  </p>
                  <p className="mt-0.5 font-semibold">
                    ${explainer.costEstimate.estimatedCostUsd.toFixed(6)} (
                    {explainer.costEstimate.estimatedAiTokens.totalTokens} tok)
                  </p>
                </div>
              </div>

              <p className="text-[11px] text-[var(--text-muted)]">
                {explainer.costEstimate.note}
              </p>

              <div className="space-y-1.5">
                <p className="font-semibold">Step-by-Step Breakdown</p>
                {explainer.steps.map((s, idx) => (
                  <div
                    key={s.nodeId}
                    className="rounded border border-[var(--border)] bg-[var(--surface)] px-3 py-2"
                  >
                    <span className="font-medium">
                      {idx + 1}. {s.label}
                    </span>{' '}
                    <span className="text-[11px] text-[var(--text-muted)]">({s.nodeType})</span>
                    <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">{s.description}</p>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      )}
    </Dialog>
  );
}
