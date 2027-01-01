'use client';

import * as React from 'react';
import Link from 'next/link';
import {
  addEdge,
  Background,
  BackgroundVariant,
  Controls,
  MiniMap,
  ReactFlow,
  ReactFlowProvider,
  useEdgesState,
  useNodesState,
  useReactFlow,
  type Connection,
  type Edge,
  type IsValidConnection,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  FlaskConical,
  GitBranch,
  Play,
  Redo2,
  RotateCcw,
  Save,
  Settings2,
  ShieldAlert,
  Sparkles,
  Square,
  Stethoscope,
  Undo2,
  Upload,
} from 'lucide-react';
import { AiWorkflowModal, type AiProposal } from '@/components/ai/ai-workflow-modal';
import {
  exportWorkflowToPortable,
  getKnownUpstreamSample,
  getNodeDefinition,
  normalizeTimezone,
  parsePortableWorkflow,
  validateWorkflowGraph,
  type GraphValidationResult,
  type ValidationIssue,
  type WorkflowDiagnosticReport,
  type WorkflowEdge,
  type WorkflowGraph,
  type WorkflowNode,
} from '@flowforge/shared';
import {
  CredentialSetupModal,
  type RequiredCredentialNeed,
  type WorkflowSetupBlocker,
} from '@/components/editor/credential-setup-modal';
import {
  DoctorModal,
  SimulationModal,
  type ExplainerReport,
  type RepairProposal,
  type SimulationReport,
} from './doctor-simulation-modals';
import { useApp } from '@/components/providers/app-provider';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { ErrorRetryState } from '@/components/ui/error-retry';
import { Input } from '@/components/ui/input';
import { fetchWithTimeout, readApiError } from '@/lib/fetch-with-timeout';
import { FlowForgeNode, type FlowCanvasNode } from './flow-node';
import { NodeLibrary } from './node-library';
import { NodeInspector, type CredentialOption } from './node-inspector';
import {
  cloneSelectionForPaste,
  createHistoryState,
  pushHistoryState,
  redoHistoryState,
  undoHistoryState,
  type EditorHistoryState,
} from './history';

interface WorkflowVersionItem {
  id: string;
  version: number;
  changelog: string | null;
  createdAt: string;
  createdBy?: { id: string; name: string | null; email: string };
  graphJson: {
    nodes?: WorkflowNode[];
    edges?: WorkflowEdge[];
  };
}

interface WorkflowResponse {
  workflow: {
    id: string;
    name: string;
    description: string | null;
    status: string;
    privacyMode: boolean;
    revision: number;
    draftGraphJson?: {
      nodes?: WorkflowNode[];
      edges?: WorkflowEdge[];
    } | null;
    viewportJson?: { x: number; y: number; zoom: number } | null;
    versions: WorkflowVersionItem[];
  };
}

type SaveState = 'saved' | 'unsaved' | 'saving' | 'failed' | 'conflict';

const nodeTypes = { flowforge: FlowForgeNode };

function toCanvasNodes(
  nodes: WorkflowNode[],
  validation: GraphValidationResult,
  onOpenContextMenu: (e: React.MouseEvent, id: string) => void,
): FlowCanvasNode[] {
  const errIds = new Set(validation.issues.filter((i) => i.severity === 'error').map((i) => i.nodeId));
  const warnIds = new Set(validation.issues.filter((i) => i.severity === 'warning').map((i) => i.nodeId));
  return nodes.map((n) => ({
    id: n.id,
    type: 'flowforge',
    position: n.position,
    data: {
      nodeType: n.type,
      category: n.category,
      label: n.label,
      config: n.config ?? {},
      credentialId: n.credentialId,
      hasError: errIds.has(n.id),
      hasWarning: warnIds.has(n.id),
      onOpenContextMenu,
    },
  }));
}

function buildEdgeVisuals(sourceHandle?: string | null): Partial<Edge> {
  if (sourceHandle === 'true') {
    return {
      label: 'True',
      style: { stroke: '#10b981', strokeWidth: 2 },
      labelStyle: { fill: '#6ee7b7', fontWeight: 600, fontSize: 11 },
      labelBgStyle: { fill: '#18181b', fillOpacity: 0.9 },
      labelBgPadding: [4, 6],
      labelBgBorderRadius: 4,
    };
  }
  if (sourceHandle === 'false') {
    return {
      label: 'False',
      style: { stroke: '#f43f5e', strokeWidth: 2 },
      labelStyle: { fill: '#fda4af', fontWeight: 600, fontSize: 11 },
      labelBgStyle: { fill: '#18181b', fillOpacity: 0.9 },
      labelBgPadding: [4, 6],
      labelBgBorderRadius: 4,
    };
  }
  return {};
}

function toCanvasEdges(edges: WorkflowEdge[]): Edge[] {
  return edges.map((e) => ({
    id: e.id,
    source: e.source,
    target: e.target,
    sourceHandle: e.sourceHandle ?? null,
    targetHandle: e.targetHandle ?? null,
    type: 'smoothstep',
    ...buildEdgeVisuals(e.sourceHandle),
  }));
}

function fromCanvasGraph(nodes: FlowCanvasNode[], edges: Edge[]): {
  nodes: WorkflowNode[];
  edges: WorkflowEdge[];
} {
  return {
    nodes: nodes.map((n) => ({
      id: n.id,
      type: n.data.nodeType,
      category: n.data.category,
      label: n.data.label,
      position: { x: Math.round(n.position.x), y: Math.round(n.position.y) },
      config: n.data.config ?? {},
      ...(n.data.credentialId ? { credentialId: n.data.credentialId } : {}),
    })),
    edges: edges.map((e) => ({
      id: e.id,
      source: e.source,
      target: e.target,
      ...(e.sourceHandle ? { sourceHandle: e.sourceHandle } : {}),
      ...(e.targetHandle ? { targetHandle: e.targetHandle } : {}),
    })),
  };
}

function computeDraftSnapshot(params: {
  name: string;
  description: string | null;
  privacyMode: boolean;
  nodes: WorkflowNode[];
  edges: WorkflowEdge[];
}): string {
  return JSON.stringify({
    name: params.name.trim() || 'Untitled Workflow',
    description: params.description ?? null,
    privacyMode: params.privacyMode,
    nodes: params.nodes.map((n) => ({
      id: n.id,
      type: n.type,
      label: n.label,
      position: n.position,
      config: n.config ?? {},
      credentialId: n.credentialId ?? null,
    })),
    edges: params.edges.map((e) => ({
      id: e.id,
      source: e.source,
      target: e.target,
      sourceHandle: e.sourceHandle ?? null,
      targetHandle: e.targetHandle ?? null,
    })),
  });
}

function EditorInner({ workflowId }: { workflowId: string }) {
  const {
    activeWorkspace,
    loadingWorkspaces,
    workspacesInitialized,
    workspaceError,
    refreshWorkspaces,
    setBreadcrumbLabel,
    userTimezone,
    toast,
  } = useApp();
  const reactFlow = useReactFlow<FlowCanvasNode, Edge>();
  const readOnly = activeWorkspace?.role === 'VIEWER';

  const [loading, setLoading] = React.useState(true);
  const [loadError, setLoadError] = React.useState<string | null>(null);
  const [workflowName, setWorkflowName] = React.useState(() =>
    typeof window !== 'undefined' ? window.sessionStorage.getItem(`ff_wf_name:${workflowId}`) ?? '' : '',
  );
  const [workflowDesc, setWorkflowDesc] = React.useState<string | null>(null);
  const [workflowStatus, setWorkflowStatus] = React.useState('DRAFT');
  const [privacyMode, setPrivacyMode] = React.useState(false);
  const [revision, setRevision] = React.useState(1);
  const [versions, setVersions] = React.useState<WorkflowVersionItem[]>([]);
  const [credentials, setCredentials] = React.useState<CredentialOption[]>([]);

  const [nodes, setNodes, onNodesChange] = useNodesState<FlowCanvasNode>([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>([]);
  const [history, setHistory] = React.useState<EditorHistoryState>(() =>
    createHistoryState({ nodes: [], edges: [] }),
  );
  const [clipboard, setClipboard] = React.useState<{ nodes: WorkflowNode[]; edges: WorkflowEdge[] } | null>(null);

  const [saveState, setSaveState] = React.useState<SaveState>('saved');
  const [libraryCollapsed, setLibraryCollapsed] = React.useState(() =>
    typeof window !== 'undefined' ? window.innerWidth < 1150 : false,
  );
  const [inspectorDismissed, setInspectorDismissed] = React.useState(false);
  const [bottomOpen, setBottomOpen] = React.useState(false);
  const [snapToGrid, setSnapToGrid] = React.useState(true);
  const [showMiniMap, setShowMiniMap] = React.useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1150 : true,
  );
  const [recentTypes, setRecentTypes] = React.useState<string[]>([]);

  const [settingsOpen, setSettingsOpen] = React.useState(false);
  const [versionsOpen, setVersionsOpen] = React.useState(false);
  const [saveVersionOpen, setSaveVersionOpen] = React.useState(false);
  const [changelog, setChangelog] = React.useState('');
  const [importOpen, setImportOpen] = React.useState(false);
  const [importText, setImportText] = React.useState('');
  const [importErrors, setImportErrors] = React.useState<string[]>([]);
  const [contextMenu, setContextMenu] = React.useState<{ x: number; y: number; nodeId: string } | null>(null);

  const [activeExecutionId, setActiveExecutionId] = React.useState<string | null>(null);
  const [isRunning, setIsRunning] = React.useState(false);
  const [execLogs, setExecLogs] = React.useState<Array<{ id: string; text: string }>>([]);
  const [credModalOpen, setCredModalOpen] = React.useState(false);
  const [credModalMode, setCredModalMode] = React.useState<'run' | 'activate'>('run');
  const [credNeeds, setCredNeeds] = React.useState<RequiredCredentialNeed[]>([]);
  const [runBlockers, setRunBlockers] = React.useState<WorkflowSetupBlocker[]>([]);
  const [serverGeminiConfigured, setServerGeminiConfigured] = React.useState(false);
  const [writeConfirmOpen, setWriteConfirmOpen] = React.useState(false);
  const [aiModalOpen, setAiModalOpen] = React.useState(false);
  const [simModalOpen, setSimModalOpen] = React.useState(false);
  const [simLoading, setSimLoading] = React.useState(false);
  const [simResult, setSimResult] = React.useState<SimulationReport | null>(null);
  const [simResultRevision, setSimResultRevision] = React.useState<number | null>(null);
  const [doctorModalOpen, setDoctorModalOpen] = React.useState(false);
  const [doctorLoading, setDoctorLoading] = React.useState(false);
  const [doctorReport, setDoctorReport] = React.useState<WorkflowDiagnosticReport | null>(null);
  const [explainer, setExplainer] = React.useState<ExplainerReport | null>(null);
  const [explainerLang, setExplainerLang] = React.useState<'en' | 'hi' | 'bn'>('en');
  const [repairLoading, setRepairLoading] = React.useState(false);
  const [repairProposal, setRepairProposal] = React.useState<RepairProposal | null>(null);
  const [repairError, setRepairError] = React.useState<string | null>(null);

  const canvasWrapRef = React.useRef<HTMLDivElement | null>(null);
  const reactFlowRef = React.useRef(reactFlow);
  reactFlowRef.current = reactFlow;
  const saveSeqRef = React.useRef(0);
  const skipNextAutoSaveRef = React.useRef(true);
  const lastSavedSnapshotRef = React.useRef('');
  const revisionRef = React.useRef(1);
  revisionRef.current = revision;
  const activeWorkspaceId = activeWorkspace?.id;

  React.useEffect(() => {
    const trimmed = workflowName.trim();
    document.title = trimmed ? `${trimmed} — FlowForge AI` : 'Loading Workflow — FlowForge AI';
    if (trimmed) {
      setBreadcrumbLabel(workflowId, trimmed);
      if (typeof window !== 'undefined') {
        window.sessionStorage.setItem(`ff_wf_name:${workflowId}`, trimmed);
      }
    } else {
      setBreadcrumbLabel(workflowId, 'Workflow');
    }
    return () => {
      setBreadcrumbLabel(workflowId, null);
    };
  }, [workflowId, workflowName, setBreadcrumbLabel]);

  const openNodeContextMenu = React.useCallback((e: React.MouseEvent, nodeId: string) => {
    setContextMenu({ x: e.clientX, y: e.clientY, nodeId });
  }, []);

  const currentGraph = React.useMemo(() => fromCanvasGraph(nodes, edges), [nodes, edges]);
  const validation = React.useMemo(
    () => validateWorkflowGraph(currentGraph.nodes, currentGraph.edges),
    [currentGraph],
  );

  const effectiveIssues = React.useMemo<ValidationIssue[]>(() => {
    const defaultGeminiCovered = new Set(
      currentGraph.nodes
        .filter((n) => n.type === 'ai_text_processor' && !n.credentialId && serverGeminiConfigured)
        .map((n) => n.id),
    );
    const items = validation.issues.filter(
      (i) => !(i.code === 'MISSING_CREDENTIAL' && i.nodeId && defaultGeminiCovered.has(i.nodeId)),
    );
    const seenKeys = new Set(items.map((i) => `${i.code}:${i.nodeId ?? ''}`));

    for (const n of currentGraph.nodes) {
      if (!n.credentialId) continue;
      const attached = credentials.find((c) => c.id === n.credentialId);
      if (attached?.healthStatus && attached.healthStatus !== 'HEALTHY') {
        const key = `UNHEALTHY_CREDENTIAL:${n.id}`;
        if (!seenKeys.has(key)) {
          seenKeys.add(key);
          items.push({
            code: 'UNHEALTHY_CREDENTIAL',
            severity: 'error',
            nodeId: n.id,
            message: `Node "${n.label}" uses "${attached.name}" (${attached.healthStatus}). Reconnect it before running or activating.`,
          });
        }
      }
    }
    return items;
  }, [validation.issues, currentGraph.nodes, serverGeminiConfigured, credentials]);

  const isWorkflowReady = React.useMemo(
    () => effectiveIssues.length === 0 && validation.executionReady,
    [effectiveIssues.length, validation.executionReady],
  );

  const selectedNode = React.useMemo(
    () => nodes.find((n) => n.selected) ?? null,
    [nodes],
  );

  React.useEffect(() => {
    if (selectedNode) {
      setInspectorDismissed(false);
    }
  }, [selectedNode]);

  // Sync validation warning/error flags onto nodes without triggering history push
  React.useEffect(() => {
    const errIds = new Set(effectiveIssues.filter((i) => i.severity === 'error').map((i) => i.nodeId));
    const warnIds = new Set(effectiveIssues.filter((i) => i.severity === 'warning').map((i) => i.nodeId));
    setNodes((prev) => {
      let changed = false;
      const next = prev.map((n) => {
        const nextErr = errIds.has(n.id);
        const nextWarn = warnIds.has(n.id);
        if (n.data.hasError === nextErr && n.data.hasWarning === nextWarn) return n;
        changed = true;
        return { ...n, data: { ...n.data, hasError: nextErr, hasWarning: nextWarn } };
      });
      return changed ? next : prev;
    });
  }, [effectiveIssues, setNodes]);

  const applyGraphToCanvas = React.useCallback(
    (rawNodes: WorkflowNode[], rawEdges: WorkflowEdge[], recordHistory = true) => {
      const val = validateWorkflowGraph(rawNodes, rawEdges);
      setNodes((prev) => {
        const selectedIds = new Set(prev.filter((n) => n.selected).map((n) => n.id));
        return toCanvasNodes(rawNodes, val, openNodeContextMenu).map((n) =>
          selectedIds.has(n.id) ? { ...n, selected: true } : n,
        );
      });
      setEdges(toCanvasEdges(rawEdges));
      if (recordHistory) {
        setHistory((h) => pushHistoryState(h, { nodes: rawNodes, edges: rawEdges }));
      }
      setSaveState('unsaved');
    },
    [openNodeContextMenu, setEdges, setNodes],
  );

  // Load workflow & credentials
  const loadWorkflow = React.useCallback(async () => {
    if (!activeWorkspaceId) {
      if (workspacesInitialized && !loadingWorkspaces) {
        setLoading(false);
      }
      return;
    }
    setLoading(true);
    setLoadError(null);
    try {
      const [wfRes, credRes, aiStatusRes] = await Promise.all([
        fetchWithTimeout(
          `/api/backend/workspaces/${activeWorkspaceId}/workflows/${workflowId}`,
          { cache: 'no-store' },
          15000,
        ),
        fetchWithTimeout(
          `/api/backend/workspaces/${activeWorkspaceId}/credentials`,
          { cache: 'no-store' },
          12000,
        ),
        fetchWithTimeout(
          `/api/backend/workspaces/${activeWorkspaceId}/ai/status`,
          { cache: 'no-store' },
          10000,
        ).catch(() => null),
      ]);

      if (aiStatusRes?.ok) {
        const aiBody = (await aiStatusRes.json()) as { serverKeyConfigured?: boolean };
        setServerGeminiConfigured(Boolean(aiBody.serverKeyConfigured));
      }

      let loadedCredentials: CredentialOption[] = [];
      if (credRes.ok) {
        const cBody = (await credRes.json()) as { credentials: CredentialOption[] };
        loadedCredentials = cBody.credentials;
        setCredentials(loadedCredentials);
      }

      if (!wfRes.ok) {
        const errMsg = await readApiError(wfRes, 'Failed to load workflow');
        setLoadError(errMsg);
        toast(errMsg, 'error');
        return;
      }

      const body = (await wfRes.json()) as WorkflowResponse;
      const wf = body.workflow;
      setWorkflowName(wf.name);
      setWorkflowDesc(wf.description);
      setWorkflowStatus(wf.status);
      setPrivacyMode(wf.privacyMode);
      setRevision(wf.revision);
      setVersions(wf.versions);

      const initialGraph = wf.draftGraphJson ?? wf.versions[0]?.graphJson ?? { nodes: [], edges: [] };
      let initNodes = Array.isArray(initialGraph.nodes) ? initialGraph.nodes : [];
      const initEdges = Array.isArray(initialGraph.edges) ? initialGraph.edges : [];
      let attachedFromOAuth = false;

      // Auto-bind matching healthy workspace credentials to unbound or deleted credential nodes
      const credById = new Map(loadedCredentials.map((c) => [c.id, c]));
      initNodes = initNodes.map((n) => {
        const def = getNodeDefinition(n.type);
        if (!def?.requiresCredential || !def.credentialProvider) return n;
        const existing = n.credentialId ? credById.get(n.credentialId) : undefined;
        if (existing && existing.healthStatus === 'HEALTHY') return n;
        const healthyMatch = loadedCredentials.find(
          (c) => c.provider === def.credentialProvider && c.healthStatus === 'HEALTHY',
        );
        if (healthyMatch && (!existing || existing.id !== healthyMatch.id)) {
          attachedFromOAuth = true;
          return { ...n, credentialId: healthyMatch.id };
        }
        return n;
      });

      // If user just returned from OAuth connect/reconnect in this workflow, auto-attach matching healthy credential
      if (typeof window !== 'undefined') {
        const urlParams = new URLSearchParams(window.location.search);
        const justConnected = urlParams.get('connected');
        const oauthErr = urlParams.get('oauth_error');
        if (justConnected) {
          const healthyMatch = loadedCredentials.find(
            (c) => c.provider === justConnected && c.healthStatus === 'HEALTHY',
          );
          if (healthyMatch) {
            initNodes = initNodes.map((n) => {
              const def = getNodeDefinition(n.type);
              if (def?.requiresCredential && def.credentialProvider === justConnected) {
                attachedFromOAuth = true;
                return { ...n, credentialId: healthyMatch.id };
              }
              return n;
            });
          }
          toast(`Connected ${justConnected} account — ready to run!`, 'success');
          window.history.replaceState({}, '', window.location.pathname);
        } else if (oauthErr) {
          toast(`Account connection issue: ${oauthErr}`, 'error');
          window.history.replaceState({}, '', window.location.pathname);
        }
      }

      const initVal = validateWorkflowGraph(initNodes, initEdges);

      skipNextAutoSaveRef.current = !attachedFromOAuth;
      lastSavedSnapshotRef.current = attachedFromOAuth
        ? ''
        : computeDraftSnapshot({
            name: wf.name,
            description: wf.description,
            privacyMode: wf.privacyMode,
            nodes: initNodes,
            edges: initEdges,
          });
      setNodes(toCanvasNodes(initNodes, initVal, openNodeContextMenu));
      setEdges(toCanvasEdges(initEdges));
      setHistory(createHistoryState({ nodes: initNodes, edges: initEdges }));
      setSaveState(attachedFromOAuth ? 'unsaved' : 'saved');

      if (wf.viewportJson && wf.viewportJson.zoom >= 0.72) {
        setTimeout(() => {
          reactFlowRef.current.setViewport(wf.viewportJson!);
        }, 60);
      } else {
        setTimeout(() => {
          reactFlowRef.current.fitView({ padding: 0.22, minZoom: 0.72, maxZoom: 1.05, duration: 150 });
        }, 120);
      }
    } catch (err) {
      setLoadError((err as Error)?.message || 'Unable to load workflow.');
    } finally {
      setLoading(false);
    }
  }, [activeWorkspaceId, loadingWorkspaces, workspacesInitialized, workflowId, openNodeContextMenu, setEdges, setNodes, toast]);

  React.useEffect(() => {
    void loadWorkflow();
  }, [loadWorkflow]);

  // Persist draft with optimistic concurrency & stale-response guard
  const persistDraft = React.useCallback(
    async (attempt = 0, graphOverride?: { nodes: WorkflowNode[]; edges: WorkflowEdge[] }) => {
      if (!activeWorkspace || readOnly) return;
      const seq = ++saveSeqRef.current;
      setSaveState('saving');

      const graph = graphOverride ?? fromCanvasGraph(nodes, edges);
      const viewport = reactFlow.getViewport();

      try {
        const res = await fetch(
          `/api/backend/workspaces/${activeWorkspace.id}/workflows/${workflowId}/draft`,
          {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              revision: revisionRef.current,
              autosave: true,
              name: workflowName.trim() || 'Untitled Workflow',
              description: workflowDesc,
              privacyMode,
              draftGraphJson: {
                name: workflowName.trim() || 'Untitled Workflow',
                description: workflowDesc ?? undefined,
                privacyMode,
                nodes: graph.nodes,
                edges: graph.edges,
              },
              viewportJson: {
                x: Math.round(viewport.x),
                y: Math.round(viewport.y),
                zoom: Number(viewport.zoom.toFixed(2)),
              },
            }),
          },
        );

        if (seq !== saveSeqRef.current) return;

        if (res.status === 409) {
          const errBody = (await res.json().catch(() => ({}))) as {
            error?: { details?: { serverRevision?: number; multiUserConflict?: boolean } };
          };
          const details = errBody.error?.details;
          if (!details?.multiUserConflict && typeof details?.serverRevision === 'number' && attempt < 1) {
            revisionRef.current = details.serverRevision;
            setRevision(details.serverRevision);
            void persistDraft(attempt + 1);
            return;
          }
          setSaveState('conflict');
          toast('Revision conflict: workflow modified by another user', 'error');
          return;
        }

        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }

        const data = (await res.json()) as {
          workflow: { revision: number };
          selfHealing?: { healed: boolean; summary: string };
        };
        lastSavedSnapshotRef.current = computeDraftSnapshot({
          name: workflowName,
          description: workflowDesc,
          privacyMode,
          nodes: graph.nodes,
          edges: graph.edges,
        });
        setRevision(data.workflow.revision);
        setSaveState('saved');
        if (data.selfHealing?.healed && data.selfHealing.summary) {
          toast(data.selfHealing.summary, 'success');
        }
      } catch {
        if (seq !== saveSeqRef.current) return;
        if (attempt < 2) {
          setTimeout(() => void persistDraft(attempt + 1), 800 * (attempt + 1));
        } else {
          setSaveState('failed');
        }
      }
    },
    [activeWorkspace, edges, nodes, privacyMode, reactFlow, readOnly, toast, workflowDesc, workflowId, workflowName],
  );

  const persistDraftRef = React.useRef(persistDraft);
  persistDraftRef.current = persistDraft;

  // Debounced Auto-Save (1.5s)
  React.useEffect(() => {
    if (loading || readOnly) return;
    const snap = computeDraftSnapshot({
      name: workflowName,
      description: workflowDesc,
      privacyMode,
      nodes: currentGraph.nodes,
      edges: currentGraph.edges,
    });
    if (snap === lastSavedSnapshotRef.current) {
      if (saveState === 'unsaved') setSaveState('saved');
      return;
    }
    if (skipNextAutoSaveRef.current) {
      skipNextAutoSaveRef.current = false;
      return;
    }
    setSaveState('unsaved');
    const timer = setTimeout(() => {
      void persistDraftRef.current();
    }, 1500);
    return () => clearTimeout(timer);
  }, [currentGraph, workflowName, workflowDesc, privacyMode, loading, readOnly, saveState]);

  // Warn before leaving with unsaved changes
  React.useEffect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (saveState === 'unsaved' || saveState === 'saving' || saveState === 'failed') {
        e.preventDefault();
      }
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [saveState]);

  const handleAddNode = React.useCallback(
    (nodeType: string, position?: { x: number; y: number }) => {
      if (readOnly) return;
      const def = getNodeDefinition(nodeType);
      if (!def) return;

      const id = `node_${crypto.randomUUID().slice(0, 8)}`;
      let pos = position;
      if (!pos) {
        const rect = canvasWrapRef.current?.getBoundingClientRect();
        if (rect && rect.width > 120 && rect.height > 120) {
          const offset = (nodes.length % 4) * 36;
          const centerFlow = reactFlowRef.current.screenToFlowPosition({
            x: rect.left + rect.width * 0.42 + offset,
            y: rect.top + rect.height * 0.42 + offset,
          });
          pos = { x: Math.round(centerFlow.x), y: Math.round(centerFlow.y) };
        } else {
          pos = {
            x: 80 + (nodes.length % 4) * 280,
            y: 100 + Math.floor(nodes.length / 4) * 140,
          };
        }
      }

      const defaultCfg = structuredClone(def.defaultConfig) as Record<string, unknown>;
      if (def.type === 'schedule_trigger') {
        const resolvedTz = normalizeTimezone(
          userTimezone ||
            (typeof Intl !== 'undefined'
              ? Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
              : 'UTC'),
        );
        defaultCfg.timezone = resolvedTz;
      }

      const newNode: WorkflowNode = {
        id,
        type: def.type,
        category: def.category,
        label: def.name,
        position: pos,
        config: defaultCfg,
      };

      const nextGraph = {
        nodes: [...currentGraph.nodes, newNode],
        edges: currentGraph.edges,
      };
      applyGraphToCanvas(nextGraph.nodes, nextGraph.edges, true);
      setRecentTypes((prev) => [def.type, ...prev.filter((t) => t !== def.type)].slice(0, 4));
      if (!position) {
        setTimeout(() => {
          reactFlowRef.current.fitView({ padding: 0.22, minZoom: 0.65, maxZoom: 1.05, duration: 180 });
        }, 60);
      }
    },
    [applyGraphToCanvas, currentGraph, nodes.length, readOnly, userTimezone],
  );

  const isValidConnection: IsValidConnection = React.useCallback(
    (conn) => {
      if (readOnly) return false;
      if (!conn.source || !conn.target || conn.source === conn.target) return false;

      const sourceNode = nodes.find((n) => n.id === conn.source);
      const targetNode = nodes.find((n) => n.id === conn.target);
      if (!sourceNode || !targetNode) return false;

      const duplicate = edges.some(
        (e) =>
          e.source === conn.source &&
          e.target === conn.target &&
          (e.sourceHandle ?? 'out') === (conn.sourceHandle ?? 'out') &&
          (e.targetHandle ?? 'in') === (conn.targetHandle ?? 'in'),
      );
      if (duplicate) return false;

      const testEdges: WorkflowEdge[] = [
        ...currentGraph.edges,
        {
          id: '__preview__',
          source: conn.source,
          target: conn.target,
          ...(conn.sourceHandle ? { sourceHandle: conn.sourceHandle } : {}),
          ...(conn.targetHandle ? { targetHandle: conn.targetHandle } : {}),
        },
      ];
      const check = validateWorkflowGraph(currentGraph.nodes, testEdges);
      return check.valid;
    },
    [currentGraph, edges, nodes, readOnly],
  );

  const onConnect = React.useCallback(
    (connection: Connection) => {
      if (readOnly || !connection.source || !connection.target) return;
      const newEdge: Edge = {
        ...connection,
        id: `edge_${crypto.randomUUID().slice(0, 8)}`,
        type: 'smoothstep',
        ...buildEdgeVisuals(connection.sourceHandle),
      };
      const nextEdges = addEdge(newEdge, edges);
      setEdges(nextEdges);
      const nextGraph = fromCanvasGraph(nodes, nextEdges);
      setHistory((h) => pushHistoryState(h, nextGraph));
      setSaveState('unsaved');
    },
    [edges, nodes, readOnly, setEdges],
  );

  const handleUndo = React.useCallback(() => {
    setHistory((h) => {
      if (h.past.length === 0) return h;
      const next = undoHistoryState(h);
      const val = validateWorkflowGraph(next.present.nodes, next.present.edges);
      setNodes((prev) => {
        const selectedIds = new Set(prev.filter((n) => n.selected).map((n) => n.id));
        return toCanvasNodes(next.present.nodes, val, openNodeContextMenu).map((n) =>
          selectedIds.has(n.id) ? { ...n, selected: true } : n,
        );
      });
      setEdges(toCanvasEdges(next.present.edges));
      setSaveState('unsaved');
      return next;
    });
  }, [openNodeContextMenu, setEdges, setNodes]);

  const handleRedo = React.useCallback(() => {
    setHistory((h) => {
      if (h.future.length === 0) return h;
      const next = redoHistoryState(h);
      const val = validateWorkflowGraph(next.present.nodes, next.present.edges);
      setNodes((prev) => {
        const selectedIds = new Set(prev.filter((n) => n.selected).map((n) => n.id));
        return toCanvasNodes(next.present.nodes, val, openNodeContextMenu).map((n) =>
          selectedIds.has(n.id) ? { ...n, selected: true } : n,
        );
      });
      setEdges(toCanvasEdges(next.present.edges));
      setSaveState('unsaved');
      return next;
    });
  }, [openNodeContextMenu, setEdges, setNodes]);

  const handleDeleteNode = React.useCallback(
    (nodeId: string) => {
      if (readOnly) return;
      const nextNodes = currentGraph.nodes.filter((n) => n.id !== nodeId);
      const nextEdges = currentGraph.edges.filter((e) => e.source !== nodeId && e.target !== nodeId);
      applyGraphToCanvas(nextNodes, nextEdges, true);
      setContextMenu(null);
    },
    [applyGraphToCanvas, currentGraph, readOnly],
  );

  const handleDuplicateNode = React.useCallback(
    (nodeId: string) => {
      if (readOnly) return;
      const target = currentGraph.nodes.find((n) => n.id === nodeId);
      if (!target) return;
      const cloned = cloneSelectionForPaste([target], currentGraph.edges);
      applyGraphToCanvas(
        [...currentGraph.nodes, ...cloned.nodes],
        [...currentGraph.edges, ...cloned.edges],
        true,
      );
      setContextMenu(null);
    },
    [applyGraphToCanvas, currentGraph, readOnly],
  );

  // Keyboard shortcuts
  React.useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isTyping =
        target?.tagName === 'INPUT' ||
        target?.tagName === 'TEXTAREA' ||
        target?.tagName === 'SELECT' ||
        target?.isContentEditable;
      if (isTyping) return;

      const mod = e.metaKey || e.ctrlKey;

      if (mod && e.key.toLowerCase() === 'z' && !e.shiftKey) {
        e.preventDefault();
        handleUndo();
      } else if (mod && e.key.toLowerCase() === 'z' && e.shiftKey) {
        e.preventDefault();
        handleRedo();
      } else if (mod && e.key.toLowerCase() === 's') {
        e.preventDefault();
        void persistDraft();
      } else if (mod && e.key.toLowerCase() === 'c') {
        const selectedIds = new Set(nodes.filter((n) => n.selected).map((n) => n.id));
        if (selectedIds.size > 0) {
          const selNodes = currentGraph.nodes.filter((n) => selectedIds.has(n.id));
          setClipboard({ nodes: selNodes, edges: currentGraph.edges });
          toast(`Copied ${selNodes.length} node(s)`, 'default');
        }
      } else if (mod && e.key.toLowerCase() === 'v') {
        if (!readOnly && clipboard && clipboard.nodes.length > 0) {
          e.preventDefault();
          const pasted = cloneSelectionForPaste(clipboard.nodes, clipboard.edges);
          applyGraphToCanvas(
            [...currentGraph.nodes, ...pasted.nodes],
            [...currentGraph.edges, ...pasted.edges],
            true,
          );
        }
      } else if (mod && e.key.toLowerCase() === 'd') {
        if (!readOnly) {
          e.preventDefault();
          const selectedIds = new Set(nodes.filter((n) => n.selected).map((n) => n.id));
          const selNodes = currentGraph.nodes.filter((n) => selectedIds.has(n.id));
          if (selNodes.length > 0) {
            const dup = cloneSelectionForPaste(selNodes, currentGraph.edges);
            applyGraphToCanvas(
              [...currentGraph.nodes, ...dup.nodes],
              [...currentGraph.edges, ...dup.edges],
              true,
            );
          }
        }
      } else if (mod && e.key.toLowerCase() === 'a') {
        e.preventDefault();
        setNodes((prev) => prev.map((n) => ({ ...n, selected: true })));
      } else if (e.key === 'Escape') {
        setNodes((prev) => prev.map((n) => ({ ...n, selected: false })));
        setContextMenu(null);
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && !readOnly) {
        const selectedNodeIds = new Set(nodes.filter((n) => n.selected).map((n) => n.id));
        const selectedEdgeIds = new Set(edges.filter((ed) => ed.selected).map((ed) => ed.id));
        if (selectedNodeIds.size > 0 || selectedEdgeIds.size > 0) {
          e.preventDefault();
          const nextNodes = currentGraph.nodes.filter((n) => !selectedNodeIds.has(n.id));
          const nextEdges = currentGraph.edges.filter(
            (ed) =>
              !selectedEdgeIds.has(ed.id) &&
              !selectedNodeIds.has(ed.source) &&
              !selectedNodeIds.has(ed.target),
          );
          applyGraphToCanvas(nextNodes, nextEdges, true);
        }
      } else if (e.key.toLowerCase() === 'f' && !mod) {
        reactFlow.fitView({ duration: 250 });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    applyGraphToCanvas,
    clipboard,
    currentGraph,
    edges,
    handleRedo,
    handleUndo,
    nodes,
    persistDraft,
    reactFlow,
    readOnly,
    setNodes,
    toast,
  ]);

  function handleExportJson() {
    const portable = exportWorkflowToPortable({
      name: workflowName,
      description: workflowDesc,
      privacyMode,
      nodes: currentGraph.nodes,
      edges: currentGraph.edges,
      viewport: reactFlow.getViewport(),
    });
    const blob = new Blob([JSON.stringify(portable, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${workflowName.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'workflow'}.flowforge.json`;
    a.click();
    URL.revokeObjectURL(url);
    toast('Workflow exported as portable JSON', 'success');
  }

  function handleImportConfirm(e: React.FormEvent) {
    e.preventDefault();
    const parsed = parsePortableWorkflow(importText);
    if (!parsed.success) {
      setImportErrors(parsed.errors);
      return;
    }
    const graphValidation = validateWorkflowGraph(parsed.data.nodes, parsed.data.edges);
    if (!graphValidation.valid) {
      setImportErrors(graphValidation.issues.map((i) => i.message));
      return;
    }

    setWorkflowName(parsed.data.name);
    setWorkflowDesc(parsed.data.description ?? null);
    setPrivacyMode(parsed.data.privacyMode);
    applyGraphToCanvas(parsed.data.nodes, parsed.data.edges, true);
    setImportOpen(false);
    setImportText('');
    setImportErrors([]);
    toast('Workflow imported into draft', 'success');
  }

  async function handleSaveVersion(e: React.FormEvent) {
    e.preventDefault();
    if (!activeWorkspace || readOnly) return;
    const res = await fetch(
      `/api/backend/workspaces/${activeWorkspace.id}/workflows/${workflowId}/versions`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          changelog: changelog.trim() || undefined,
          graphJson: {
            name: workflowName,
            description: workflowDesc ?? undefined,
            privacyMode,
            nodes: currentGraph.nodes,
            edges: currentGraph.edges,
          },
        }),
      },
    );
    if (!res.ok) {
      const err = (await res.json()) as { error?: { message?: string } };
      toast(err.error?.message ?? 'Failed to save version', 'error');
      return;
    }
    const data = (await res.json()) as {
      version: WorkflowVersionItem;
      workflow: { revision: number };
    };
    setVersions((prev) => [data.version, ...prev]);
    setRevision(data.workflow.revision);
    setSaveVersionOpen(false);
    setChangelog('');
    setSaveState('saved');
    toast(`Saved immutable snapshot v${data.version.version}`, 'success');
  }

  async function handleRestoreVersion(versionId: string) {
    if (!activeWorkspace || readOnly) return;
    const res = await fetch(
      `/api/backend/workspaces/${activeWorkspace.id}/workflows/${workflowId}/versions/${versionId}/restore`,
      { method: 'POST' },
    );
    if (!res.ok) {
      toast('Failed to restore version', 'error');
      return;
    }
    setVersionsOpen(false);
    await loadWorkflow();
    toast('Version restored as active draft', 'success');
  }

  // Subscribe to SSE when an execution is active
  React.useEffect(() => {
    if (!activeWorkspaceId || !activeExecutionId) return;

    const es = new EventSource(
      `/api/backend/workspaces/${activeWorkspaceId}/executions/${activeExecutionId}/stream`,
    );

    const handleNodeEvent = (ev: MessageEvent) => {
      try {
        const data = JSON.parse(ev.data) as {
          nodeKey?: string;
          status?: FlowCanvasNode['data']['execStatus'];
          durationMs?: number;
          attempt?: number;
          message?: string;
          type?: string;
        };
        if (!data.nodeKey) return;
        setNodes((prev) =>
          prev.map((n) =>
            n.id === data.nodeKey
              ? {
                  ...n,
                  data: {
                    ...n.data,
                    execStatus: data.status,
                    execDurationMs: data.durationMs,
                    execAttempt: data.attempt,
                  },
                }
              : n,
          ),
        );
        setEdges((prev) =>
          prev.map((ed) => ({
            ...ed,
            animated: data.status === 'RUNNING' && ed.target === data.nodeKey,
          })),
        );
        setExecLogs((prev) => [
          ...prev.slice(-49),
          {
            id: `${Date.now()}-${Math.random()}`,
            text: `[${data.type ?? 'node'}] ${data.nodeKey}: ${data.status}${data.message ? ` — ${data.message}` : ''}`,
          },
        ]);
      } catch {
        // ignore parse error
      }
    };

    const handleEnd = (ev: MessageEvent) => {
      setIsRunning(false);
      setEdges((prev) => prev.map((ed) => ({ ...ed, animated: false })));
      try {
        const data = JSON.parse(ev.data) as { status?: string; message?: string };
        setExecLogs((prev) => [
          ...prev.slice(-49),
          {
            id: `${Date.now()}-end`,
            text: `[execution] finished with ${data.status ?? 'UNKNOWN'}${data.message ? ` — ${data.message}` : ''}`,
          },
        ]);
        toast(
          data.status === 'SUCCESS'
            ? 'Workflow execution completed'
            : `Execution ended: ${data.status ?? 'FAILED'}`,
          data.status === 'SUCCESS' ? 'success' : 'error',
        );
      } catch {
        // ignore
      }
      es.close();
    };

    es.addEventListener('node.started', handleNodeEvent);
    es.addEventListener('node.retrying', handleNodeEvent);
    es.addEventListener('node.completed', handleNodeEvent);
    es.addEventListener('node.failed', handleNodeEvent);
    es.addEventListener('node.skipped', handleNodeEvent);
    es.addEventListener('execution.completed', handleEnd);
    es.addEventListener('execution.failed', handleEnd);
    es.addEventListener('execution.cancelled', handleEnd);
    es.addEventListener('execution.timed_out', handleEnd);

    return () => {
      es.close();
    };
  }, [activeExecutionId, activeWorkspaceId, setEdges, setNodes, toast]);

  function buildFullGraph(): WorkflowGraph {
    return {
      name: workflowName.trim() || 'Untitled Workflow',
      description: workflowDesc ?? undefined,
      privacyMode,
      nodes: currentGraph.nodes,
      edges: currentGraph.edges,
    };
  }

  async function handleRunSimulation() {
    if (!activeWorkspaceId) return;
    setSimModalOpen(true);
    setSimLoading(true);
    try {
      const res = await fetch(
        `/api/backend/workspaces/${activeWorkspaceId}/workflows/${workflowId}/simulate`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ graph: buildFullGraph(), persistSimulation: true }),
        },
      );
      if (res.ok) {
        const body = (await res.json()) as {
          simulation: SimulationReport & {
            workflowRevision?: number;
            selfHealing?: { healed: boolean; summary: string };
          };
        };
        const nextRev = body.simulation.workflowRevision ?? revision;
        if (typeof body.simulation.workflowRevision === 'number') {
          revisionRef.current = body.simulation.workflowRevision;
          setRevision(body.simulation.workflowRevision);
        }
        setSimResult(body.simulation);
        setSimResultRevision(nextRev);
        if (body.simulation.selfHealing?.healed && body.simulation.selfHealing.summary) {
          toast(body.simulation.selfHealing.summary, 'success');
        }
      } else {
        toast('Simulation failed to start.', 'error');
      }
    } finally {
      setSimLoading(false);
    }
  }

  async function handleOpenDoctor(
    lang: 'en' | 'hi' | 'bn' = explainerLang,
    graphOverride?: { nodes: WorkflowNode[]; edges: WorkflowEdge[] },
  ) {
    if (!activeWorkspaceId) return;
    setDoctorModalOpen(true);
    setDoctorLoading(true);
    setRepairProposal(null);
    setRepairError(null);
    try {
      const fullGraph: WorkflowGraph = graphOverride
        ? {
            name: workflowName.trim() || 'Untitled Workflow',
            description: workflowDesc ?? undefined,
            privacyMode,
            nodes: graphOverride.nodes,
            edges: graphOverride.edges,
          }
        : buildFullGraph();
      const relevantSimulation =
        simResult && simResultRevision === revision ? simResult : undefined;
      const [diagRes, expRes] = await Promise.all([
        fetch(`/api/backend/workspaces/${activeWorkspaceId}/doctor/diagnose`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            workflowId,
            workflowRevision: revision,
            graph: fullGraph,
            simulation: relevantSimulation,
          }),
        }),
        fetch(`/api/backend/workspaces/${activeWorkspaceId}/doctor/explain`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ workflowId, graph: fullGraph, language: lang }),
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

  async function handleChangeExplainerLang(lang: 'en' | 'hi' | 'bn') {
    setExplainerLang(lang);
    if (!activeWorkspaceId) return;
    const res = await fetch(`/api/backend/workspaces/${activeWorkspaceId}/doctor/explain`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ workflowId, graph: buildFullGraph(), language: lang }),
    });
    if (res.ok) {
      const b = (await res.json()) as { explanation: ExplainerReport };
      setExplainer(b.explanation);
    }
  }

  async function handleRequestRepair(privacyConsent: boolean) {
    if (!activeWorkspaceId) return;
    setRepairLoading(true);
    setRepairError(null);
    try {
      const res = await fetch(`/api/backend/workspaces/${activeWorkspaceId}/doctor/repair`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          workflowId,
          graph: buildFullGraph(),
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

  function handleApplyRepair(repairedGraph: WorkflowGraph) {
    applyGraphToCanvas(repairedGraph.nodes, repairedGraph.edges, true);
    setDoctorModalOpen(false);
    toast('Applied AI repair to draft. Review and save when ready.', 'success');
  }

  function findCredentialNeeds(): RequiredCredentialNeed[] {
    const needs: RequiredCredentialNeed[] = [];
    for (const n of currentGraph.nodes) {
      const def = getNodeDefinition(n.type);
      if (!def?.requiresCredential || !def.credentialProvider) continue;
      const provider = def.credentialProvider;
      const attached = n.credentialId ? credentials.find((c) => c.id === n.credentialId) : undefined;
      const healthyFallback = credentials.find(
        (c) => c.provider === provider && (!c.healthStatus || c.healthStatus === 'HEALTHY'),
      );

      if (!attached) {
        // AI Text Processor can automatically run on Default (Server) Gemini key when configured
        if (n.type === 'ai_text_processor' && (serverGeminiConfigured || healthyFallback)) {
          continue;
        }
        needs.push({
          nodeId: n.id,
          nodeLabel: n.label,
          provider,
          reason: `The "${n.label}" step needs access to your ${provider.replace('_', ' ')} account.`,
          status: 'missing',
          statusMessage: 'No account or key is attached to this step yet.',
          existingHealthyCredentialId: healthyFallback?.id,
          existingHealthyCredentialName: healthyFallback?.name,
        });
      } else if (attached.healthStatus && attached.healthStatus !== 'HEALTHY') {
        needs.push({
          nodeId: n.id,
          nodeLabel: n.label,
          provider,
          reason: `The "${n.label}" step uses "${attached.name}", which needs attention.`,
          status: attached.healthStatus === 'EXPIRED' || attached.healthStatus === 'REVOKED' ? 'expired' : 'unhealthy',
          statusMessage:
            attached.lastError ||
            `Connection status is ${attached.healthStatus}. Reconnect to refresh permissions.`,
          existingHealthyCredentialId:
            healthyFallback && healthyFallback.id !== attached.id ? healthyFallback.id : undefined,
          existingHealthyCredentialName:
            healthyFallback && healthyFallback.id !== attached.id ? healthyFallback.name : undefined,
        });
      }
    }
    return needs;
  }

  function findRunBlockers(): WorkflowSetupBlocker[] {
    const blockers: WorkflowSetupBlocker[] = [];
    const seen = new Set<string>();
    const nodeById = new Map(currentGraph.nodes.map((n) => [n.id, n]));

    for (const issue of effectiveIssues) {
      if (issue.code === 'MISSING_CREDENTIAL' || issue.code === 'UNHEALTHY_CREDENTIAL') continue;
      const node = issue.nodeId ? nodeById.get(issue.nodeId) : undefined;
      let field: string | undefined;
      let fieldLabel: string | undefined;
      let placeholder: string | undefined;

      if (issue.code === 'MISSING_SPREADSHEET_ID') {
        field = 'spreadsheetIdOrUrl';
        fieldLabel = 'Google Spreadsheet ID or URL';
        placeholder = 'https://docs.google.com/spreadsheets/d/.../edit';
      } else if (node && (node.type === 'gmail_create_draft' || node.type === 'gmail_send_message')) {
        const cfg = (node.config ?? {}) as Record<string, unknown>;
        if (!String(cfg.to ?? '').trim()) {
          field = 'to';
          fieldLabel = 'Recipient Email';
          placeholder = 'recipient@example.com';
        } else if (!String(cfg.subject ?? '').trim()) {
          field = 'subject';
          fieldLabel = 'Email Subject';
          placeholder = 'Daily Summary';
        }
      } else if (node && node.type === 'http_request' && !String((node.config as Record<string, unknown>)?.url ?? '').trim()) {
        field = 'url';
        fieldLabel = 'Endpoint URL';
        placeholder = 'https://api.service.com/endpoint';
      } else if (node && node.type.startsWith('github_')) {
        const cfg = (node.config ?? {}) as Record<string, unknown>;
        if (!String(cfg.owner ?? '').trim()) {
          field = 'owner';
          fieldLabel = 'GitHub Owner';
          placeholder = 'octocat';
        } else if (!String(cfg.repo ?? '').trim()) {
          field = 'repo';
          fieldLabel = 'GitHub Repository';
          placeholder = 'hello-world';
        }
      } else if (node && node.type === 'telegram_send_message' && !String((node.config as Record<string, unknown>)?.chatId ?? '').trim()) {
        field = 'chatId';
        fieldLabel = 'Telegram Chat ID';
        placeholder = '123456789';
      }

      const dedupeKey = `${issue.code}:${issue.nodeId ?? 'graph'}:${field ?? ''}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      blockers.push({
        nodeId: issue.nodeId,
        nodeLabel: node?.label ?? 'Workflow Graph',
        field,
        fieldLabel,
        placeholder,
        code: issue.code,
        message: issue.message,
      });
    }

    return blockers;
  }

  async function executeWorkflowRun(skipConfirm = false, bypassCredentialPrompt = false) {
    if (!activeWorkspaceId || readOnly) return;
    const needs = bypassCredentialPrompt ? [] : findCredentialNeeds();
    const blockers = findRunBlockers();

    if (needs.length > 0 || blockers.length > 0) {
      setCredModalMode('run');
      setCredNeeds(needs);
      setRunBlockers(blockers);
      setCredModalOpen(true);
      if (!validation.valid || effectiveIssues.length > 0) {
        setBottomOpen(true);
      }
      return;
    }

    if (!validation.valid || !isWorkflowReady) {
      setBottomOpen(true);
      toast('Fix workflow validation errors before running.', 'error');
      return;
    }

    const hasExternalWrite = currentGraph.nodes.some(
      (n) =>
        n.type === 'http_request' &&
        ['POST', 'PUT', 'PATCH', 'DELETE'].includes(String(n.config?.method ?? 'GET').toUpperCase()),
    );
    if (hasExternalWrite && !skipConfirm) {
      setWriteConfirmOpen(true);
      return;
    }

    setWriteConfirmOpen(false);
    // Persist latest draft first if unsaved
    if (saveState === 'unsaved') {
      await persistDraft();
    }

    // Reset node execution badges
    setNodes((prev) =>
      prev.map((n) => ({
        ...n,
        data: { ...n.data, execStatus: 'PENDING', execDurationMs: undefined, execAttempt: undefined },
      })),
    );
    setExecLogs([{ id: 'start', text: '[execution] queuing workflow run...' }]);
    setBottomOpen(true);
    setIsRunning(true);

    const res = await fetch(
      `/api/backend/workspaces/${activeWorkspaceId}/executions/workflows/${workflowId}/run`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      },
    );

    if (!res.ok) {
      setIsRunning(false);
      const err = (await res.json()) as { error?: { message?: string } };
      toast(err.error?.message ?? 'Failed to start execution', 'error');
      return;
    }

    const body = (await res.json()) as {
      execution: { id: string };
      selfHealing?: { healed: boolean; summary: string };
    };
    if (body.selfHealing?.healed && body.selfHealing.summary) {
      toast(body.selfHealing.summary, 'success');
      setExecLogs((prev) => [
        ...prev,
        { id: `self-heal-${Date.now()}`, text: `[self-heal] ${body.selfHealing!.summary}` },
      ]);
    }
    setActiveExecutionId(body.execution.id);
  }

  async function handleCancelExecution() {
    if (!activeWorkspaceId || !activeExecutionId) return;
    const res = await fetch(
      `/api/backend/workspaces/${activeWorkspaceId}/executions/${activeExecutionId}/cancel`,
      { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' },
    );
    if (res.ok) {
      toast('Cancellation requested', 'default');
    }
  }

  async function handleToggleActive(bypassBlockerModal = false) {
    if (!activeWorkspaceId || readOnly) return;
    const activating = workflowStatus !== 'ACTIVE';
    const action = activating ? 'activate' : 'deactivate';

    if (activating && !bypassBlockerModal) {
      const needs = findCredentialNeeds();
      const blockers = findRunBlockers();
      if (needs.length > 0 || blockers.length > 0) {
        setCredModalMode('activate');
        setCredNeeds(needs);
        setRunBlockers(blockers);
        setCredModalOpen(true);
        setBottomOpen(true);
        toast('Resolve all workflow setup blockers before activating.', 'error');
        return;
      }
    }

    if (activating && saveState === 'unsaved') {
      await persistDraft();
    }

    const res = await fetch(
      `/api/backend/workspaces/${activeWorkspaceId}/workflows/${workflowId}/${action}`,
      { method: 'POST' },
    );
    if (!res.ok) {
      const err = (await res.json()) as { error?: { message?: string } };
      toast(err.error?.message ?? `Failed to ${action} workflow`, 'error');
      return;
    }
    const body = (await res.json()) as { workflow: { status: string } };
    setWorkflowStatus(body.workflow.status);
    toast(activating ? 'Workflow activated' : 'Workflow paused back to Draft', 'success');
  }

  if (loading) {
    return (
      <div className="flex h-[calc(100vh-3.5rem)] items-center justify-center text-xs text-[var(--text-muted)]">
        Loading visual workflow editor...
      </div>
    );
  }

  if (workspaceError || loadError) {
    return (
      <div className="mx-auto max-w-xl py-12">
        <ErrorRetryState
          title="Could not load workflow editor"
          message={workspaceError ?? loadError ?? 'Request failed.'}
          retrying={loadingWorkspaces || loading}
          onRetry={() => {
            if (workspaceError) {
              void refreshWorkspaces();
            } else {
              void loadWorkflow();
            }
          }}
        />
      </div>
    );
  }

  return (
    <div className="flex h-[calc(100vh-3.5rem)] flex-col overflow-hidden bg-[var(--bg)]">
      {/* Top Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] bg-[var(--surface)] px-3 py-2">
        <div className="flex items-center gap-2">
          <Link href="/workflows">
            <Button variant="ghost" size="icon" aria-label="Back to workflows">
              <ArrowLeft className="h-4 w-4" />
            </Button>
          </Link>
          <input
            aria-label="Workflow name"
            title={workflowName || 'Untitled Workflow'}
            disabled={readOnly}
            value={workflowName}
            onChange={(e) => setWorkflowName(e.target.value)}
            className="h-8 w-52 sm:w-72 max-w-xs truncate rounded border border-transparent bg-transparent px-2 text-sm font-semibold hover:border-[var(--border)] focus:border-violet-500 focus:bg-[var(--surface-elevated)] focus:outline-none disabled:opacity-70"
          />
          <Badge>{workflowStatus}</Badge>
          {readOnly && <Badge tone="amber">Read-only (Viewer)</Badge>}
          <span className="text-[11px] text-[var(--text-muted)]">
            {saveState === 'saving' && 'Saving...'}
            {saveState === 'saved' && 'Saved'}
            {saveState === 'unsaved' && 'Unsaved changes'}
            {saveState === 'failed' && 'Save failed'}
            {saveState === 'conflict' && 'Revision conflict'}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <Button
            variant="ghost"
            size="icon"
            title="Undo (Cmd/Ctrl+Z)"
            aria-label="Undo"
            disabled={readOnly || history.past.length === 0}
            onClick={handleUndo}
          >
            <Undo2 className="h-4 w-4" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            title="Redo (Cmd/Ctrl+Shift+Z)"
            aria-label="Redo"
            disabled={readOnly || history.future.length === 0}
            onClick={handleRedo}
          >
            <Redo2 className="h-4 w-4" />
          </Button>

          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setBottomOpen(true);
              toast(
                isWorkflowReady
                  ? 'Workflow graph is valid and ready to run.'
                  : `Found ${effectiveIssues.length} workflow setup ${effectiveIssues.length === 1 ? 'issue' : 'issues'}.`,
                isWorkflowReady ? 'success' : 'error',
              );
            }}
          >
            {isWorkflowReady ? (
              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
            ) : (
              <AlertTriangle className="h-3.5 w-3.5 text-rose-400" />
            )}
            Validate
          </Button>

          <Button variant="outline" size="sm" disabled={readOnly} onClick={() => setImportOpen(true)}>
            <Upload className="h-3.5 w-3.5" /> Import
          </Button>
          <Button variant="outline" size="sm" onClick={handleExportJson}>
            <Download className="h-3.5 w-3.5" /> Export
          </Button>

          <Button
            variant="outline"
            size="sm"
            disabled={readOnly}
            onClick={() => setSaveVersionOpen(true)}
          >
            <Save className="h-3.5 w-3.5" /> Save Version
          </Button>

          <Button variant="outline" size="sm" onClick={() => setVersionsOpen(true)}>
            <GitBranch className="h-3.5 w-3.5" /> Versions ({versions.length})
          </Button>

          <Button
            variant="ghost"
            size="icon"
            aria-label="Editor settings"
            onClick={() => setSettingsOpen(true)}
          >
            <Settings2 className="h-4 w-4" />
          </Button>

          <Button
            variant="outline"
            size="sm"
            disabled={nodes.length === 0}
            onClick={() => void handleOpenDoctor()}
          >
            <Stethoscope className="h-3.5 w-3.5 text-emerald-400" />
            {`Doctor (${effectiveIssues.length})`}
          </Button>

          <Button
            variant="outline"
            size="sm"
            disabled={nodes.length === 0}
            onClick={() => void handleRunSimulation()}
          >
            <FlaskConical className="h-3.5 w-3.5 text-amber-400" />
            Simulate
          </Button>

          <Button
            variant="outline"
            size="sm"
            disabled={readOnly}
            onClick={() => setAiModalOpen(true)}
          >
            <Sparkles className="h-3.5 w-3.5 text-violet-400" />
            {nodes.length === 0 ? 'Generate with AI' : 'AI Edit'}
          </Button>

          <Button
            variant="outline"
            size="sm"
            disabled={readOnly}
            onClick={() => void handleToggleActive(false)}
          >
            {workflowStatus === 'ACTIVE' ? 'Deactivate' : 'Activate'}
          </Button>

          {isRunning ? (
            <Button variant="danger" size="sm" onClick={handleCancelExecution}>
              <Square className="h-3.5 w-3.5" /> Cancel
            </Button>
          ) : (
            <Button
              size="sm"
              disabled={readOnly || nodes.length === 0}
              onClick={() => void executeWorkflowRun(false)}
            >
              <Play className="h-3.5 w-3.5" /> Run Workflow
            </Button>
          )}
        </div>
      </div>

      {/* Main 3-Pane Workspace */}
      <div className="flex min-h-0 flex-1">
        <NodeLibrary
          collapsed={libraryCollapsed}
          onToggleCollapse={() => {
            setLibraryCollapsed((p) => !p);
            setTimeout(() => {
              reactFlowRef.current.fitView({ padding: 0.22, minZoom: 0.72, maxZoom: 1.05, duration: 180 });
            }, 180);
          }}
          recentTypes={recentTypes}
          readOnly={readOnly}
          onAddNode={(type) => handleAddNode(type)}
        />

        {/* Center Canvas */}
        <div
          ref={canvasWrapRef}
          className="relative flex-1"
          onDragOver={(e) => {
            e.preventDefault();
            e.dataTransfer.dropEffect = 'move';
          }}
          onDrop={(e) => {
            e.preventDefault();
            if (readOnly) return;
            const nodeType = e.dataTransfer.getData('application/flowforge-node');
            if (!nodeType) return;
            const pos = reactFlow.screenToFlowPosition({ x: e.clientX, y: e.clientY });
            handleAddNode(nodeType, pos);
          }}
          onClick={() => setContextMenu(null)}
        >
          <ReactFlow
            nodes={nodes}
            edges={edges}
            nodeTypes={nodeTypes}
            onNodesChange={readOnly ? undefined : onNodesChange}
            onEdgesChange={readOnly ? undefined : onEdgesChange}
            onConnect={onConnect}
            isValidConnection={isValidConnection}
            onNodeDragStop={() => {
              if (!readOnly) {
                setHistory((h) => pushHistoryState(h, fromCanvasGraph(nodes, edges)));
              }
            }}
            snapToGrid={snapToGrid}
            snapGrid={[16, 16]}
            nodesDraggable={!readOnly}
            nodesConnectable={!readOnly}
            elementsSelectable
            minZoom={0.45}
            maxZoom={1.5}
            fitView
            fitViewOptions={{ padding: 0.22, minZoom: 0.72, maxZoom: 1.05 }}
            className="bg-[var(--bg)]"
          >
            <Background variant={BackgroundVariant.Dots} gap={16} size={1} color="#3f3f46" />
            <Controls className="!border !border-[var(--border)] !bg-[var(--surface)]" />
            {showMiniMap && (
              <MiniMap
                pannable
                zoomable
                style={{ width: 148, height: 96 }}
                className="!bottom-3 !right-3 !border !border-[var(--border)] !bg-[var(--surface)]/90 !shadow-md"
                nodeColor="#8b5cf6"
              />
            )}
          </ReactFlow>

          {/* Empty Canvas Onboarding */}
          {nodes.length === 0 && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-6">
              <div className="max-w-sm rounded-lg border border-dashed border-[var(--border)] bg-[var(--surface)]/90 p-5 text-center shadow-sm">
                <p className="text-sm font-medium">Start building your workflow</p>
                <p className="mt-1.5 text-xs text-[var(--text-muted)]">
                  Drag or click a Trigger node from the left library to place your first node on the
                  canvas.
                </p>
              </div>
            </div>
          )}

          {/* Node Context Menu */}
          {contextMenu && !readOnly && (
            <div
              style={{ top: contextMenu.y, left: contextMenu.x }}
              className="fixed z-50 w-40 rounded-md border border-[var(--border)] bg-[var(--surface)] p-1 shadow-xl"
            >
              <button
                type="button"
                onClick={() => handleDuplicateNode(contextMenu.nodeId)}
                className="flex w-full rounded px-2.5 py-1.5 text-left text-xs hover:bg-[var(--surface-elevated)]"
              >
                Duplicate node
              </button>
              <button
                type="button"
                onClick={() => handleDeleteNode(contextMenu.nodeId)}
                className="flex w-full rounded px-2.5 py-1.5 text-left text-xs text-rose-400 hover:bg-rose-500/10"
              >
                Delete node
              </button>
            </div>
          )}
        </div>

        {/* Right Node Inspector */}
        <NodeInspector
          node={selectedNode}
          nodeIssues={
            selectedNode ? effectiveIssues.filter((i) => i.nodeId === selectedNode.id) : []
          }
          userTimezone={userTimezone}
          collapsed={inspectorDismissed}
          onClosePanel={() => {
            setInspectorDismissed(true);
            setNodes((prev) => prev.map((n) => ({ ...n, selected: false })));
          }}
          credentials={credentials}
          upstreamSamples={
            selectedNode
              ? currentGraph.edges
                  .filter((e) => e.target === selectedNode.id)
                  .map((e) => {
                    const src = currentGraph.nodes.find((n) => n.id === e.source);
                    if (!src) return null;
                    const simNode = simResult?.nodeResults.find((nr) => nr.nodeId === src.id);
                    return {
                      nodeId: src.id,
                      label: src.label,
                      nodeType: src.type,
                      sample: simNode?.output ?? getKnownUpstreamSample(src.type),
                    };
                  })
                  .filter((x): x is { nodeId: string; label: string; nodeType: string; sample: unknown } => Boolean(x))
              : []
          }
          readOnly={readOnly}
          onChangeLabel={(nodeId, label) => {
            const nextNodes = currentGraph.nodes.map((n) =>
              n.id === nodeId ? { ...n, label } : n,
            );
            applyGraphToCanvas(nextNodes, currentGraph.edges, true);
          }}
          onChangeConfig={(nodeId, nextConfig) => {
            const nextNodes = currentGraph.nodes.map((n) =>
              n.id === nodeId ? { ...n, config: nextConfig } : n,
            );
            applyGraphToCanvas(nextNodes, currentGraph.edges, true);
          }}
          onChangeCredential={(nodeId, credentialId) => {
            const nextNodes = currentGraph.nodes.map((n) =>
              n.id === nodeId ? { ...n, credentialId } : n,
            );
            applyGraphToCanvas(nextNodes, currentGraph.edges, true);
          }}
          onRequestConnectCredential={(nodeId, provider) => {
            const targetNode = currentGraph.nodes.find((n) => n.id === nodeId);
            setRunBlockers([]);
            setCredNeeds([
              {
                nodeId,
                nodeLabel: targetNode?.label ?? nodeId,
                provider,
                reason: `Connect your ${provider.replace('_', ' ')} account for "${targetNode?.label ?? nodeId}".`,
                status: 'missing',
                statusMessage: 'No healthy credential is selected for this step yet.',
              },
            ]);
            setCredModalOpen(true);
          }}
          onDuplicate={handleDuplicateNode}
          onDelete={handleDeleteNode}
        />
      </div>

      {/* Bottom Collapsible Panel */}
      <div className="border-t border-[var(--border)] bg-[var(--surface)]">
        <button
          type="button"
          onClick={() => setBottomOpen((p) => !p)}
          className="flex w-full items-center justify-between px-4 py-1.5 text-xs hover:bg-[var(--surface-elevated)]"
        >
          <div className="flex items-center gap-4">
            <span className="font-medium">
              {`Validation (${effectiveIssues.length} ${effectiveIssues.length === 1 ? 'issue' : 'issues'})`}
            </span>
            <span className="text-[var(--text-muted)]">
              {`Nodes: ${validation.stats.nodeCount} • Edges: ${validation.stats.edgeCount} • Max Depth: ${validation.stats.maxDepth}`}
            </span>
            <span className="text-[var(--text-muted)]">{`Revision: ${revision}`}</span>
          </div>
          {bottomOpen ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronUp className="h-3.5 w-3.5" />}
        </button>

        {bottomOpen && (
          <div className="grid max-h-44 gap-4 overflow-y-auto border-t border-[var(--border)] p-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                Validation Issues
              </p>
              {effectiveIssues.length === 0 ? (
                <p className="text-xs text-emerald-400">No structural or configuration issues found.</p>
              ) : (
                effectiveIssues.map((issue, idx) => (
                  <div
                    key={`${issue.code}-${idx}`}
                    className={`flex items-start gap-1.5 text-xs ${
                      issue.severity === 'error' ? 'text-rose-400' : 'text-amber-400'
                    }`}
                  >
                    <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    <span>{issue.message}</span>
                  </div>
                ))
              )}
            </div>
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                  Execution Logs
                </p>
                {activeExecutionId && (
                  <Link
                    href={`/executions/${activeExecutionId}`}
                    className="text-[11px] text-violet-400 hover:underline"
                  >
                    Inspect execution details →
                  </Link>
                )}
              </div>
              {execLogs.length === 0 ? (
                <p className="text-xs text-[var(--text-muted)]">
                  Click Run Workflow to stream live node execution logs here.
                </p>
              ) : (
                <div className="space-y-1 font-mono text-[11px]">
                  {execLogs.map((l) => (
                    <p key={l.id}>{l.text}</p>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Save Version Dialog */}
      <Dialog
        open={saveVersionOpen}
        onClose={() => setSaveVersionOpen(false)}
        title="Save Immutable Version"
        description="Creates a permanent, read-only workflow snapshot."
      >
        <form onSubmit={handleSaveVersion} className="space-y-4">
          <Input
            label="Changelog (optional)"
            placeholder="e.g., Added HTTP retry settings"
            value={changelog}
            onChange={(e) => setChangelog(e.target.value)}
          />
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setSaveVersionOpen(false)}>
              Cancel
            </Button>
            <Button type="submit">Create version</Button>
          </div>
        </form>
      </Dialog>

      {/* Version History Dialog */}
      <Dialog
        open={versionsOpen}
        onClose={() => setVersionsOpen(false)}
        title="Version History"
        description="Restore any historical snapshot as the active mutable draft."
      >
        <div className="max-h-72 space-y-2 overflow-y-auto">
          {versions.map((v) => (
            <div
              key={v.id}
              className="flex items-center justify-between gap-3 rounded-md border border-[var(--border)] bg-[var(--surface-elevated)] p-3 text-xs"
            >
              <div>
                <p className="font-medium">
                  v{v.version} — {v.changelog || 'Snapshot'}
                </p>
                <p className="text-[11px] text-[var(--text-muted)]">
                  {new Date(v.createdAt).toLocaleString()} •{' '}
                  {Array.isArray(v.graphJson?.nodes) ? v.graphJson.nodes.length : 0} nodes
                </p>
              </div>
              {!readOnly && (
                <Button variant="outline" size="sm" onClick={() => handleRestoreVersion(v.id)}>
                  <RotateCcw className="h-3 w-3" /> Restore
                </Button>
              )}
            </div>
          ))}
        </div>
      </Dialog>

      {/* Import JSON Dialog */}
      <Dialog
        open={importOpen}
        onClose={() => setImportOpen(false)}
        title="Import Portable Workflow JSON"
        description="Importing replaces the current draft canvas after schema validation."
      >
        <form onSubmit={handleImportConfirm} className="space-y-4">
          <input
            type="file"
            accept=".json,application/json"
            onChange={async (e) => {
              const file = e.target.files?.[0];
              if (file) {
                setImportText(await file.text());
                setImportErrors([]);
              }
            }}
            className="block w-full text-xs text-[var(--text-muted)]"
          />
          <textarea
            rows={6}
            placeholder="Paste exported .flowforge.json content..."
            value={importText}
            onChange={(e) => {
              setImportText(e.target.value);
              setImportErrors([]);
            }}
            className="w-full rounded-md border border-[var(--border)] bg-[var(--surface-elevated)] p-2 font-mono text-[11px]"
          />
          {importErrors.length > 0 && (
            <div className="rounded border border-rose-500/30 bg-rose-500/10 p-2.5 text-[11px] text-rose-400">
              {importErrors.map((err) => (
                <p key={err}>• {err}</p>
              ))}
            </div>
          )}
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setImportOpen(false)}>
              Cancel
            </Button>
            <Button type="submit">Replace draft</Button>
          </div>
        </form>
      </Dialog>

      {/* Editor Settings Dialog */}
      <Dialog open={settingsOpen} onClose={() => setSettingsOpen(false)} title="Editor Settings">
        <div className="space-y-3 text-xs">
          <label className="flex items-center justify-between">
            <span>Snap to 16px grid</span>
            <input
              type="checkbox"
              checked={snapToGrid}
              onChange={(e) => setSnapToGrid(e.target.checked)}
              className="h-4 w-4 accent-violet-600"
            />
          </label>
          <label className="flex items-center justify-between">
            <span>Show mini-map</span>
            <input
              type="checkbox"
              checked={showMiniMap}
              onChange={(e) => setShowMiniMap(e.target.checked)}
              className="h-4 w-4 accent-violet-600"
            />
          </label>
          <label className="flex items-center justify-between">
            <span>Privacy Mode (keep local, no external AI)</span>
            <input
              type="checkbox"
              disabled={readOnly}
              checked={privacyMode}
              onChange={(e) => setPrivacyMode(e.target.checked)}
              className="h-4 w-4 accent-violet-600"
            />
          </label>
        </div>
      </Dialog>
      {/* Confirm External Write Action */}
      <Dialog
        open={writeConfirmOpen}
        onClose={() => setWriteConfirmOpen(false)}
        title="Confirm External Write Action"
        description="This workflow contains HTTP POST/PUT/PATCH/DELETE requests that may modify external resources."
      >
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={() => setWriteConfirmOpen(false)}>
            Cancel
          </Button>
          <Button onClick={() => void executeWorkflowRun(true)}>Confirm &amp; Run</Button>
        </div>
      </Dialog>

      <AiWorkflowModal
        open={aiModalOpen}
        onClose={() => setAiModalOpen(false)}
        mode={nodes.length === 0 ? 'generate' : 'edit'}
        currentGraph={{
          name: workflowName,
          description: workflowDesc ?? undefined,
          privacyMode,
          nodes: currentGraph.nodes,
          edges: currentGraph.edges,
        }}
        onApply={(proposal: AiProposal) => {
          setWorkflowName(proposal.graph.name);
          if (proposal.graph.description !== undefined) {
            setWorkflowDesc(proposal.graph.description);
          }
          applyGraphToCanvas(proposal.graph.nodes, proposal.graph.edges, true);
          setTimeout(() => reactFlow.fitView({ duration: 250, padding: 0.2 }), 50);
          toast('AI workflow proposal applied to canvas (draft)', 'success');
        }}
      />

      <SimulationModal
        open={simModalOpen}
        onClose={() => setSimModalOpen(false)}
        loading={simLoading}
        simulation={simResult}
        onRerun={() => void handleRunSimulation()}
      />

      <DoctorModal
        open={doctorModalOpen}
        onClose={() => setDoctorModalOpen(false)}
        loading={doctorLoading}
        report={doctorReport}
        explainer={explainer}
        explainerLang={explainerLang}
        onChangeExplainerLang={(lang) => void handleChangeExplainerLang(lang)}
        privacyMode={privacyMode}
        repairLoading={repairLoading}
        repairProposal={repairProposal}
        repairError={repairError}
        onRequestRepair={(consent) => void handleRequestRepair(consent)}
        onApplyRepair={handleApplyRepair}
        onApplyCredentialFix={async (targetNodeId, credId) => {
          const nextNodes = currentGraph.nodes.map((n) =>
            n.id === targetNodeId ? { ...n, credentialId: credId } : n,
          );
          const nextGraph = { nodes: nextNodes, edges: currentGraph.edges };
          applyGraphToCanvas(nextNodes, currentGraph.edges, true);
          await persistDraft(0, nextGraph);
          toast('Credential applied to node', 'success');
          await handleOpenDoctor(explainerLang, nextGraph);
        }}
      />

      {activeWorkspaceId && (
        <CredentialSetupModal
          open={credModalOpen}
          onClose={() => setCredModalOpen(false)}
          workspaceId={activeWorkspaceId}
          mode={credModalMode}
          needs={credNeeds}
          blockers={runBlockers}
          onBeforeOAuthRedirect={async () => {
            await persistDraft();
          }}
          onAttachCredential={(targetNodeId, credId) => {
            const nextNodes = currentGraph.nodes.map((n) =>
              n.id === targetNodeId ? { ...n, credentialId: credId } : n,
            );
            applyGraphToCanvas(nextNodes, currentGraph.edges, true);
            setCredNeeds((prev) => prev.filter((item) => item.nodeId !== targetNodeId));
            void fetch(`/api/backend/workspaces/${activeWorkspaceId}/credentials`, {
              cache: 'no-store',
            })
              .then((r) => (r.ok ? r.json() : null))
              .then((b: { credentials?: CredentialOption[] } | null) => {
                if (b?.credentials) setCredentials(b.credentials);
              });
          }}
          onApplyBlockerConfig={(targetNodeId, field, value) => {
            const nextNodes = currentGraph.nodes.map((n) =>
              n.id === targetNodeId
                ? { ...n, config: { ...(n.config ?? {}), [field]: value } }
                : n,
            );
            applyGraphToCanvas(nextNodes, currentGraph.edges, true);
            setRunBlockers((prev) =>
              prev.filter((item) => !(item.nodeId === targetNodeId && item.field === field)),
            );
          }}
          onInspectNode={(targetNodeId) => {
            setNodes((prev) => prev.map((n) => ({ ...n, selected: n.id === targetNodeId })));
            setCredModalOpen(false);
          }}
          onAllResolved={() => {
            setCredModalOpen(false);
            setTimeout(() => {
              if (credModalMode === 'activate') {
                void handleToggleActive(true);
              } else {
                void executeWorkflowRun(false, true);
              }
            }, 150);
          }}
        />
      )}
    </div>
  );
}

export function WorkflowEditor({ workflowId }: { workflowId: string }) {
  return (
    <ReactFlowProvider>
      <EditorInner workflowId={workflowId} />
    </ReactFlowProvider>
  );
}
