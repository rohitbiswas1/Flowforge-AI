'use client';

import * as React from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { ArrowLeft, RotateCcw, Square, Stethoscope } from 'lucide-react';
import type { WorkflowDiagnosticReport, WorkflowGraph } from '@flowforge/shared';
import {
  DoctorModal,
  type ExplainerReport,
  type RepairProposal,
} from '@/components/editor/doctor-simulation-modals';
import { useApp } from '@/components/providers/app-provider';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, Skeleton } from '@/components/ui/card';

interface NodeExecutionDetail {
  id: string;
  nodeKey: string;
  nodeType: string;
  status: string;
  attempt: number;
  startedAt: string;
  finishedAt: string | null;
  durationMs: number | null;
  inputJson: unknown;
  outputJson: unknown;
  errorJson: unknown;
  logsJson: Array<{ level: string; message: string; timestamp: string }> | null;
}

interface ExecutionDetail {
  id: string;
  status: string;
  triggerType: string;
  isSimulation?: boolean;
  startedAt: string;
  finishedAt: string | null;
  durationMs: number | null;
  errorMessage: string | null;
  cancellationReason: string | null;
  resultJson: unknown;
  workflow: { id: string; name: string; privacyMode?: boolean; revision?: number };
  workflowVersion: { id: string; version: number };
  nodeExecutions: NodeExecutionDetail[];
}

export default function ExecutionDetailPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const { activeWorkspace, toast } = useApp();
  const [execution, setExecution] = React.useState<ExecutionDetail | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [doctorOpen, setDoctorOpen] = React.useState(false);
  const [doctorLoading, setDoctorLoading] = React.useState(false);

  React.useEffect(() => {
    document.title = execution?.workflow?.name
      ? `${execution.workflow.name} Execution — FlowForge AI`
      : 'Execution Details — FlowForge AI';
  }, [execution?.workflow?.name]);
  const [doctorReport, setDoctorReport] = React.useState<WorkflowDiagnosticReport | null>(null);
  const [explainer, setExplainer] = React.useState<ExplainerReport | null>(null);
  const [explainerLang, setExplainerLang] = React.useState<'en' | 'hi' | 'bn'>('en');
  const [repairLoading, setRepairLoading] = React.useState(false);
  const [repairProposal, setRepairProposal] = React.useState<RepairProposal | null>(null);
  const [repairError, setRepairError] = React.useState<string | null>(null);

  const loadDetail = React.useCallback(async () => {
    if (!activeWorkspace || !params.id) return;
    const res = await fetch(
      `/api/backend/workspaces/${activeWorkspace.id}/executions/${params.id}`,
      { cache: 'no-store' },
    );
    if (res.ok) {
      const body = (await res.json()) as { execution: ExecutionDetail };
      setExecution(body.execution);
    }
    setLoading(false);
  }, [activeWorkspace, params.id]);

  React.useEffect(() => {
    void loadDetail();
  }, [loadDetail]);

  // Live SSE updates while QUEUED or RUNNING
  React.useEffect(() => {
    if (!activeWorkspace || !execution) return;
    if (execution.status !== 'QUEUED' && execution.status !== 'RUNNING') return;

    const es = new EventSource(
      `/api/backend/workspaces/${activeWorkspace.id}/executions/${execution.id}/stream`,
    );
    const refresh = () => void loadDetail();
    es.addEventListener('node.started', refresh);
    es.addEventListener('node.completed', refresh);
    es.addEventListener('node.failed', refresh);
    es.addEventListener('node.skipped', refresh);
    es.addEventListener('execution.completed', refresh);
    es.addEventListener('execution.failed', refresh);
    es.addEventListener('execution.cancelled', refresh);
    es.addEventListener('execution.timed_out', refresh);

    return () => es.close();
  }, [activeWorkspace, execution, loadDetail]);

  async function handleCancel() {
    if (!activeWorkspace || !execution) return;
    const res = await fetch(
      `/api/backend/workspaces/${activeWorkspace.id}/executions/${execution.id}/cancel`,
      { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' },
    );
    if (res.ok) {
      toast('Execution cancelled', 'success');
      await loadDetail();
    }
  }

  async function handleRetry() {
    if (!activeWorkspace || !execution) return;
    const res = await fetch(
      `/api/backend/workspaces/${activeWorkspace.id}/executions/${execution.id}/retry`,
      { method: 'POST' },
    );
    if (res.ok) {
      const body = (await res.json()) as { execution: { id: string } };
      toast('Retry execution started', 'success');
      router.push(`/executions/${body.execution.id}`);
    }
  }

  async function handleDiagnose(lang: 'en' | 'hi' | 'bn' = explainerLang) {
    if (!activeWorkspace || !execution) return;
    setDoctorOpen(true);
    setDoctorLoading(true);
    setRepairProposal(null);
    setRepairError(null);
    try {
      const [diagRes, expRes] = await Promise.all([
        fetch(`/api/backend/workspaces/${activeWorkspace.id}/doctor/diagnose`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ workflowId: execution.workflow.id, executionId: execution.id }),
        }),
        fetch(`/api/backend/workspaces/${activeWorkspace.id}/doctor/explain`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ workflowId: execution.workflow.id, language: lang }),
        }),
      ]);
      if (diagRes.ok) {
        const b = (await diagRes.json()) as { report: WorkflowDiagnosticReport };
        setDoctorReport(b.report);
      }
      if (expRes.ok) {
        const b = (await expRes.json()) as { explanation: ExplainerReport };
        setExplainer(b.explanation);
      }
    } finally {
      setDoctorLoading(false);
    }
  }

  async function handleRequestRepair(privacyConsent: boolean) {
    if (!activeWorkspace || !execution) return;
    setRepairLoading(true);
    setRepairError(null);
    try {
      const res = await fetch(`/api/backend/workspaces/${activeWorkspace.id}/doctor/repair`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          workflowId: execution.workflow.id,
          executionId: execution.id,
          allowAiWithPrivacyConsent: privacyConsent,
        }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        proposal?: RepairProposal;
        error?: { message?: string };
      };
      if (!res.ok || !body.proposal) {
        setRepairError(body.error?.message ?? 'Failed to generate AI repair.');
        return;
      }
      setRepairProposal(body.proposal);
    } finally {
      setRepairLoading(false);
    }
  }

  async function handleApplyRepair(repairedGraph: WorkflowGraph) {
    if (!activeWorkspace || !execution) return;
    const wfRes = await fetch(
      `/api/backend/workspaces/${activeWorkspace.id}/workflows/${execution.workflow.id}`,
      { cache: 'no-store' },
    );
    if (!wfRes.ok) {
      toast('Could not load latest workflow revision.', 'error');
      return;
    }
    const wfBody = (await wfRes.json()) as { workflow: { revision: number } };
    const saveRes = await fetch(
      `/api/backend/workspaces/${activeWorkspace.id}/workflows/${execution.workflow.id}/draft`,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          revision: wfBody.workflow.revision,
          name: repairedGraph.name,
          description: repairedGraph.description ?? null,
          draftGraphJson: repairedGraph,
        }),
      },
    );
    if (!saveRes.ok) {
      toast('Revision conflict or validation error while saving repair.', 'error');
      return;
    }
    setDoctorOpen(false);
    toast('Repair saved to workflow draft. Open in Editor to review and run.', 'success');
  }

  if (loading) {
    return (
      <div className="mx-auto max-w-5xl space-y-4">
        <Skeleton className="h-10 w-64" />
        <Skeleton className="h-48 w-full" />
      </div>
    );
  }

  if (!execution) {
    return (
      <div className="mx-auto max-w-3xl space-y-4">
        <p className="text-sm text-[var(--text-muted)]">Execution record not found.</p>
        <Link href="/executions">
          <Button variant="outline" size="sm">
            <ArrowLeft className="h-3.5 w-3.5" /> Back to executions
          </Button>
        </Link>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <Link href="/executions">
            <Button variant="ghost" size="icon" aria-label="Back to executions">
              <ArrowLeft className="h-4 w-4" />
            </Button>
          </Link>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-xl font-semibold tracking-tight">{execution.workflow.name}</h1>
              <Badge
                tone={
                  execution.status === 'SUCCESS'
                    ? 'emerald'
                    : execution.status === 'FAILED' || execution.status === 'TIMED_OUT'
                      ? 'rose'
                      : 'violet'
                }
              >
                {execution.status}
              </Badge>
              {(execution.isSimulation || execution.triggerType === 'SIMULATION') && (
                <Badge tone="amber">SIMULATION</Badge>
              )}
            </div>
            <p className="text-xs text-[var(--text-muted)]">
              Execution {execution.id.slice(0, 8)} • Version v{execution.workflowVersion.version} •
              Trigger: {execution.triggerType} • Duration:{' '}
              {execution.durationMs !== null ? `${execution.durationMs} ms` : 'Running'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {(execution.status === 'QUEUED' || execution.status === 'RUNNING') && (
            <Button variant="danger" size="sm" onClick={handleCancel}>
              <Square className="h-3.5 w-3.5" /> Cancel
            </Button>
          )}
          <Button variant="outline" size="sm" onClick={() => void handleDiagnose()}>
            <Stethoscope className="h-3.5 w-3.5 text-emerald-400" /> Diagnose &amp; Repair
          </Button>
          <Button variant="outline" size="sm" onClick={handleRetry}>
            <RotateCcw className="h-3.5 w-3.5" /> Retry
          </Button>
          <Link href={`/workflows/${execution.workflow.id}/editor`}>
            <Button variant="outline" size="sm">
              Open in Editor
            </Button>
          </Link>
        </div>
      </div>

      {execution.errorMessage && (
        <div className="rounded-md border border-rose-500/30 bg-rose-500/10 p-4 text-xs text-rose-300">
          <p className="font-medium text-rose-400">Execution Error</p>
          <p className="mt-1">{execution.errorMessage}</p>
        </div>
      )}

      <div className="space-y-3">
        <h2 className="text-sm font-medium">Node Executions ({execution.nodeExecutions.length})</h2>
        {execution.nodeExecutions.map((ne) => (
          <Card key={ne.id} className="space-y-3 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="text-xs font-semibold">{ne.nodeKey}</span>
                <Badge>{ne.nodeType}</Badge>
                <Badge
                  tone={
                    ne.status === 'SUCCESS'
                      ? 'emerald'
                      : ne.status === 'FAILED' || ne.status === 'TIMED_OUT'
                        ? 'rose'
                        : 'neutral'
                  }
                >
                  {ne.status}
                </Badge>
              </div>
              <span className="text-[11px] text-[var(--text-muted)]">
                Attempt {ne.attempt} • {ne.durationMs !== null ? `${ne.durationMs} ms` : '—'}
              </span>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <p className="mb-1 text-[11px] font-medium text-[var(--text-muted)]">
                  Redacted Input
                </p>
                <pre className="max-h-40 overflow-auto rounded border border-[var(--border)] bg-[var(--surface-elevated)] p-2 font-mono text-[11px]">
                  {JSON.stringify(ne.inputJson ?? null, null, 2)}
                </pre>
              </div>
              <div>
                <p className="mb-1 text-[11px] font-medium text-[var(--text-muted)]">
                  {ne.errorJson ? 'Error' : 'Redacted Output'}
                </p>
                <pre className="max-h-40 overflow-auto rounded border border-[var(--border)] bg-[var(--surface-elevated)] p-2 font-mono text-[11px]">
                  {JSON.stringify(ne.errorJson ?? ne.outputJson ?? null, null, 2)}
                </pre>
              </div>
            </div>

            {Array.isArray(ne.logsJson) && ne.logsJson.length > 0 && (
              <div>
                <p className="mb-1 text-[11px] font-medium text-[var(--text-muted)]">Logs</p>
                <div className="space-y-1 rounded border border-[var(--border)] bg-[var(--surface-elevated)] p-2 font-mono text-[11px]">
                  {ne.logsJson.map((l, idx) => (
                    <p key={idx}>
                      [{l.level}] {l.message}
                    </p>
                  ))}
                </div>
              </div>
            )}
          </Card>
        ))}
      </div>

      <DoctorModal
        open={doctorOpen}
        onClose={() => setDoctorOpen(false)}
        loading={doctorLoading}
        report={doctorReport}
        explainer={explainer}
        explainerLang={explainerLang}
        onChangeExplainerLang={(lang) => {
          setExplainerLang(lang);
          void handleDiagnose(lang);
        }}
        privacyMode={Boolean(execution.workflow.privacyMode)}
        repairLoading={repairLoading}
        repairProposal={repairProposal}
        repairError={repairError}
        onRequestRepair={(consent) => void handleRequestRepair(consent)}
        onApplyRepair={(g) => void handleApplyRepair(g)}
      />
    </div>
  );
}
