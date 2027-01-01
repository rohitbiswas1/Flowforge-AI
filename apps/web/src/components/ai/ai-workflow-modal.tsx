'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Loader2,
  RefreshCw,
  Sparkles,
  Wand2,
} from 'lucide-react';
import { detectPromptLanguage, normalizeTimezone, type WorkflowGraph } from '@flowforge/shared';
import { useApp } from '@/components/providers/app-provider';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { fetchWithTimeout } from '@/lib/fetch-with-timeout';

interface AiStatusResponse {
  configured: boolean;
  serverKeyConfigured: boolean;
  defaultModel: string;
  suggestedModels: string[];
  workspaceGeminiCredentials: Array<{ id: string; name: string; maskedPreview: string }>;
}

export interface AiProposal {
  graph: WorkflowGraph;
  detectedLanguage: 'en' | 'hi' | 'bn';
  explanation: string;
  nodeExplanations: Record<string, string>;
  requiredCredentials: Array<{ nodeId: string; provider: string; reason: string }>;
  missingParameters: Array<{ nodeId: string; field: string; reason: string }>;
  clarificationQuestions: string[];
  warnings: string[];
  assumptions: string[];
  unsupportedRequests: Array<{ requested: string; alternative: string }>;
  changeSummary?: string[];
  diff?: {
    addedNodes: string[];
    removedNodes: string[];
    modifiedNodes: string[];
    addedEdges: number;
    removedEdges: number;
  };
  selfHealing?: {
    healed: boolean;
    fixCount: number;
    summary: string;
    fixes: Array<{ description: string }>;
  };
  meta: {
    model: string;
    latencyMs: number;
    repairAttempts: number;
    validationLatencyMs: number;
  };
}

const EXAMPLE_PROMPTS = [
  {
    label: 'Public API Filter',
    text: 'Fetch todo items from https://jsonplaceholder.typicode.com/todos, filter completed equals true, and save the result.',
  },
  {
    label: 'Conditional Alert',
    text: 'Check an API endpoint with HTTP Request, branch with If/Else on status 200, and log success or warning.',
  },
  {
    label: 'Hindi (हिन्दी)',
    text: 'हर सुबह एक API से डेटा लाएं, उसे फ़िल्टर करें और परिणाम सेव करें।',
  },
  {
    label: 'Bengali (বাংলা)',
    text: 'একটি API থেকে ডেটা এনে ফিল্টার করুন এবং ফলাফল সংরক্ষণ করুন।',
  },
];

const EDIT_EXAMPLES = [
  'Add a filter after the HTTP Request',
  'Change the manual trigger to a daily schedule',
  'Add an AI summarization step before saving',
];

export function AiWorkflowModal({
  open,
  onClose,
  mode,
  currentGraph,
  onApply,
}: {
  open: boolean;
  onClose: () => void;
  mode: 'generate' | 'edit';
  currentGraph?: WorkflowGraph;
  onApply: (proposal: AiProposal, promptText: string) => Promise<{ workflowId?: string } | void> | void;
}) {
  const router = useRouter();
  const { activeWorkspace, userTimezone, toast } = useApp();
  const [prompt, setPrompt] = React.useState('');
  const [model, setModel] = React.useState('gemini-3.5-flash-lite');
  const [credentialId, setCredentialId] = React.useState('');
  const [statusInfo, setStatusInfo] = React.useState<AiStatusResponse | null>(null);
  const [generating, setGenerating] = React.useState(false);
  const [statusStage, setStatusStage] = React.useState('');
  const [applying, setApplying] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [proposal, setProposal] = React.useState<AiProposal | null>(null);
  const [savedWorkflowId, setSavedWorkflowId] = React.useState<string | null>(null);
  const inFlightRef = React.useRef(false);

  const detectedLang = React.useMemo(() => detectPromptLanguage(prompt), [prompt]);

  React.useEffect(() => {
    if (!open || !activeWorkspace) return;
    setError(null);
    fetchWithTimeout(`/api/backend/workspaces/${activeWorkspace.id}/ai/status`, { cache: 'no-store' }, 8000)
      .then((r) => (r.ok ? r.json() : null))
      .then((d: AiStatusResponse | null) => {
        if (d) {
          setStatusInfo(d);
          setModel(d.defaultModel || 'gemini-3.5-flash-lite');
        }
      })
      .catch(() => {});
  }, [open, activeWorkspace]);

  function handleClose() {
    setProposal(null);
    setSavedWorkflowId(null);
    setError(null);
    onClose();
  }

  async function handleGenerate(e?: React.FormEvent) {
    e?.preventDefault();
    if (inFlightRef.current || generating || applying) return;
    if (!activeWorkspace) return;
    if (!prompt.trim()) {
      setError(
        'Please describe the automation you want to build — for example: "Every morning, fetch open GitHub issues and save them to Google Sheets."',
      );
      return;
    }
    inFlightRef.current = true;
    setGenerating(true);
    setStatusStage('Generating workflow…');
    setError(null);

    try {
      const endpoint =
        mode === 'edit'
          ? `/api/backend/workspaces/${activeWorkspace.id}/ai/edit`
          : `/api/backend/workspaces/${activeWorkspace.id}/ai/generate`;

      const browserTz =
        typeof Intl !== 'undefined'
          ? Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
          : 'UTC';
      const timezone = normalizeTimezone(userTimezone || browserTz);

      const payload =
        mode === 'edit'
          ? {
              instruction: prompt.trim(),
              currentGraph,
              model,
              ...(credentialId ? { credentialId } : {}),
            }
          : {
              prompt: prompt.trim(),
              model,
              timezone,
              ...(credentialId ? { credentialId } : {}),
            };

      const res = await fetchWithTimeout(
        endpoint,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        },
        55000,
      );

      const body = (await res.json().catch(() => ({}))) as {
        proposal?: AiProposal;
        error?: { code?: string; message?: string };
      };

      if (!res.ok || !body.proposal) {
        const isUnclear =
          res.status === 422 ||
          body.error?.code === 'PROMPT_UNCLEAR' ||
          body.error?.code === 'VALIDATION_ERROR';
        setError(
          isUnclear
            ? (body.error?.code === 'PROMPT_UNCLEAR' && body.error.message
                ? body.error.message
                : 'Could not understand that request as an automation. Please describe the trigger, data source, and destination — or pick one of the example prompts above.')
            : body.error?.message ?? 'AI generation failed. Please check your prompt and retry.',
        );
        return;
      }

      if (mode === 'generate') {
        setStatusStage('Saving draft workflow…');
        const applyResult = await onApply(body.proposal, prompt.trim());
        setProposal(body.proposal);
        setSavedWorkflowId(applyResult && 'workflowId' in applyResult ? applyResult.workflowId ?? null : null);
        return;
      }

      setProposal(body.proposal);
    } catch (err) {
      setError(
        (err as Error)?.message ||
          'Unable to reach the AI generation service. Please try again.',
      );
    } finally {
      inFlightRef.current = false;
      setGenerating(false);
      setStatusStage('');
    }
  }

  async function handleApproveAndApply() {
    if (savedWorkflowId) {
      const targetId = savedWorkflowId;
      handleClose();
      router.push(`/workflows/${targetId}/editor`);
      return;
    }
    if (!proposal) return;
    setApplying(true);
    try {
      await onApply(proposal, prompt.trim());
      handleClose();
      setPrompt('');
    } catch (err) {
      toast((err as Error)?.message || 'Failed to apply workflow proposal', 'error');
    } finally {
      setApplying(false);
    }
  }

  return (
    <Dialog
      open={open}
      onClose={handleClose}
      title={mode === 'edit' ? 'Edit Workflow with AI' : 'Generate Workflow with AI'}
      description={
        mode === 'edit'
          ? 'Describe changes in English, Hindi, or Bengali. Review the proposed diff before applying.'
          : 'Describe your automation in English, Hindi, or Bengali. Generated workflows remain drafts until reviewed.'
      }
    >
      <div className="max-h-[75vh] space-y-4 overflow-y-auto pr-1">
        {statusInfo && !statusInfo.configured && (
          <div className="rounded-md border border-amber-500/30 bg-amber-500/10 p-2.5 text-[11px] text-amber-300">
            Gemini API key is not configured. Add a free Gemini credential in Credentials or set{' '}
            <code>GEMINI_DEFAULT_API_KEY</code> on the server.
          </div>
        )}

        <form onSubmit={handleGenerate} className="space-y-3">
          <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)]">
            <span>Prompt</span>
            <Badge tone="violet">
              Language:{' '}
              {detectedLang === 'hi' ? 'Hindi (हिन्दी)' : detectedLang === 'bn' ? 'Bengali (বাংলা)' : 'English'}
            </Badge>
          </div>

          <textarea
            rows={3}
            placeholder={
              mode === 'edit'
                ? 'e.g., Add a filter after the HTTP Request where completed equals true'
                : 'e.g., Every morning, fetch internship listings from an API, filter paid roles, and save the results.'
            }
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            required
            className="w-full rounded-md border border-[var(--border)] bg-[var(--surface-elevated)] p-2.5 text-xs focus:border-violet-500 focus:outline-none"
          />

          {/* Example Chips */}
          <div className="flex flex-wrap gap-1.5">
            {(mode === 'edit' ? EDIT_EXAMPLES.map((t) => ({ label: t, text: t })) : EXAMPLE_PROMPTS).map(
              (ex) => (
                <button
                  key={ex.label}
                  type="button"
                  onClick={() => setPrompt(ex.text)}
                  className="rounded border border-[var(--border)] bg-[var(--surface-elevated)] px-2 py-1 text-[10px] text-[var(--text-muted)] hover:border-violet-500/40 hover:text-[var(--text)]"
                >
                  {ex.label}
                </button>
              ),
            )}
          </div>

          <div className="grid gap-2 sm:grid-cols-2">
            <div>
              <label htmlFor="ai-model-select" className="mb-1 block text-[11px] text-[var(--text-muted)]">
                Gemini Model
              </label>
              <select
                id="ai-model-select"
                value={model}
                onChange={(e) => setModel(e.target.value)}
                className="h-8 w-full rounded-md border border-[var(--border)] bg-[var(--surface-elevated)] px-2 text-xs"
              >
                {(statusInfo?.suggestedModels ?? ['gemini-3.5-flash-lite', 'gemini-2.5-flash', 'gemini-2.5-flash-lite']).map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </div>

            {statusInfo && (
              <div>
                <label htmlFor="ai-cred-select" className="mb-1 block text-[11px] text-[var(--text-muted)]">
                  Gemini Key
                </label>
                <select
                  id="ai-cred-select"
                  value={credentialId}
                  onChange={(e) => setCredentialId(e.target.value)}
                  className="h-8 w-full rounded-md border border-[var(--border)] bg-[var(--surface-elevated)] px-2 text-xs"
                >
                  {statusInfo.serverKeyConfigured && <option value="">Default (Server)</option>}
                  {!statusInfo.serverKeyConfigured && statusInfo.workspaceGeminiCredentials.length === 0 && (
                    <option value="">No key configured</option>
                  )}
                  {statusInfo.workspaceGeminiCredentials.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} ({c.maskedPreview})
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          {error && (
            <div className="space-y-2 rounded-md border border-rose-500/30 bg-rose-500/10 p-2.5 text-xs text-rose-400">
              <p>{error}</p>
              <div className="flex flex-wrap items-center gap-3 text-[11px]">
                <button
                  type="button"
                  disabled={generating}
                  onClick={() => void handleGenerate()}
                  className="inline-flex items-center gap-1 rounded border border-rose-400/40 bg-rose-500/10 px-2 py-1 font-medium text-rose-200 hover:bg-rose-500/20"
                >
                  <RefreshCw className="h-3 w-3" /> Retry
                </button>
                {error.toLowerCase().includes('daily free ai limit') && (
                  <>
                    <a
                      href="https://aistudio.google.com/apikey"
                      target="_blank"
                      rel="noreferrer"
                      className="font-medium text-violet-300 underline"
                    >
                      Get free Gemini key at Google AI Studio →
                    </a>
                    <a href="/credentials?provider=gemini" className="font-medium text-violet-300 underline">
                      Add key in Credentials →
                    </a>
                  </>
                )}
              </div>
            </div>
          )}

          {generating && (
            <div className="flex items-center gap-2 rounded-md border border-violet-500/30 bg-violet-500/10 px-3 py-2 text-xs text-violet-200">
              <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />
              <span>{statusStage || 'Generating workflow…'}</span>
            </div>
          )}

          <div className="flex justify-end gap-2">
            <Button variant="ghost" size="sm" disabled={generating || applying} onClick={handleClose}>
              {savedWorkflowId ? 'Done' : 'Cancel'}
            </Button>
            <Button type="submit" size="sm" disabled={generating || applying || prompt.trim().length === 0}>
              {generating ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" /> {statusStage || 'Generating workflow…'}
                </>
              ) : proposal ? (
                <>
                  <RefreshCw className="h-3.5 w-3.5" /> Regenerate
                </>
              ) : (
                <>
                  <Sparkles className="h-3.5 w-3.5" /> Generate
                </>
              )}
            </Button>
          </div>
        </form>

        {/* Proposal Preview & Feedback */}
        {proposal && (
          <div className="space-y-3 border-t border-[var(--border)] pt-3">
            {savedWorkflowId && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-300">
                <span>Draft saved to workspace. Adjust the prompt above and click Regenerate, or open it in the editor.</span>
              </div>
            )}
            {proposal.selfHealing?.healed && (
              <div className="flex items-center gap-2 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-400">
                <CheckCircle2 className="h-4 w-4 shrink-0" />
                <span>{proposal.selfHealing.summary}</span>
              </div>
            )}
            <div className="flex items-center justify-between">
              <div>
                <p className="text-xs font-semibold">{proposal.graph.name}</p>
                <p className="text-[11px] text-[var(--text-muted)]">
                  {`${proposal.graph.nodes.length} nodes • ${proposal.graph.edges.length} connections • ${proposal.meta.model} (${proposal.meta.latencyMs}ms)`}
                </p>
              </div>
              <Badge tone="emerald">
                <CheckCircle2 className="h-3 w-3" /> Validated
              </Badge>
            </div>

            {proposal.explanation && (
              <p className="rounded-md border border-[var(--border)] bg-[var(--surface-elevated)] p-2.5 text-xs leading-relaxed">
                {proposal.explanation}
              </p>
            )}

            {proposal.clarificationQuestions.length > 0 && (
              <div className="space-y-1 rounded-md border border-violet-500/30 bg-violet-500/10 p-2.5 text-[11px] text-violet-200">
                <p className="font-medium text-violet-300">Optional Setup Questions</p>
                {proposal.clarificationQuestions.map((q, idx) => (
                  <p key={`q-${idx}`}>{`• ${q}`}</p>
                ))}
              </div>
            )}

            {proposal.diff && (
              <div className="rounded-md border border-violet-500/30 bg-violet-500/5 p-2.5 text-[11px]">
                <p className="font-medium text-violet-400">Proposed Changes</p>
                <p className="mt-1 text-[var(--text-muted)]">
                  +{proposal.diff.addedNodes.length} added, -{proposal.diff.removedNodes.length}{' '}
                  removed, ~{proposal.diff.modifiedNodes.length} modified
                </p>
              </div>
            )}

            {/* Node list */}
            <div className="space-y-1.5">
              <p className="text-[11px] font-medium text-[var(--text-muted)]">Nodes</p>
              {proposal.graph.nodes.map((n) => (
                <div
                  key={n.id}
                  className="rounded border border-[var(--border)] bg-[var(--surface-elevated)]/60 px-2.5 py-1.5 text-[11px]"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-medium">{n.label}</span>
                    <span className="text-[10px] uppercase text-[var(--text-muted)]">{n.type}</span>
                  </div>
                  {proposal.nodeExplanations[n.id] && (
                    <p className="mt-0.5 text-[10px] text-[var(--text-muted)]">
                      {proposal.nodeExplanations[n.id]}
                    </p>
                  )}
                </div>
              ))}
            </div>

            {(proposal.requiredCredentials.length > 0 ||
              proposal.missingParameters.length > 0 ||
              proposal.warnings.length > 0) && (
              <div className="space-y-1 rounded-md border border-amber-500/30 bg-amber-500/10 p-2.5 text-[11px] text-amber-300">
                <p className="flex items-center gap-1 font-medium">
                  <AlertTriangle className="h-3.5 w-3.5" /> Configuration &amp; Warnings
                </p>
                {proposal.requiredCredentials.map((c, idx) => (
                  <p key={`cred-${idx}`}>
                    • Credential ({c.provider}) for {c.nodeId}: {c.reason}
                  </p>
                ))}
                {proposal.missingParameters.map((m, idx) => (
                  <p key={`param-${idx}`}>
                    • Missing {m.field} on {m.nodeId}: {m.reason}
                  </p>
                ))}
                {proposal.warnings.map((w, idx) => (
                  <p key={`warn-${idx}`}>• {w}</p>
                ))}
              </div>
            )}

            <div className="flex items-center justify-between border-t border-[var(--border)] pt-3">
              <span className="text-[10px] text-[var(--text-muted)]">
                Remains a draft until reviewed &amp; activated.
              </span>
              <div className="flex items-center gap-2">
                {savedWorkflowId && (
                  <Button size="sm" variant="ghost" onClick={handleClose}>
                    Stay here
                  </Button>
                )}
                <Button size="sm" disabled={applying} onClick={handleApproveAndApply}>
                  {savedWorkflowId ? (
                    <>
                      Open in Editor <ArrowRight className="h-3.5 w-3.5" />
                    </>
                  ) : (
                    <>
                      <Wand2 className="h-3.5 w-3.5" />
                      {applying
                        ? 'Applying...'
                        : mode === 'edit'
                          ? 'Apply to Canvas'
                          : 'Create Draft & Open'}
                    </>
                  )}
                </Button>
              </div>
            </div>
          </div>
        )}
      </div>
    </Dialog>
  );
}
