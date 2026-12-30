'use client';

import * as React from 'react';
import { Handle, Position, type Node, type NodeProps } from '@xyflow/react';
import {
  AlertTriangle,
  Braces,
  Clock,
  Database,
  Filter,
  GitFork,
  Github,
  Globe,
  Hourglass,
  Mail,
  Play,
  Send,
  Sheet,
  ShieldCheck,
  Shuffle,
  Sparkles,
  Terminal,
  Webhook,
} from 'lucide-react';
import { describeCronSchedule, getNodeDefinition, normalizeTimezone, type NodeCategory } from '@flowforge/shared';

export interface FlowNodeData extends Record<string, unknown> {
  nodeType: string;
  category: NodeCategory;
  label: string;
  config: Record<string, unknown>;
  credentialId?: string;
  hasError?: boolean;
  hasWarning?: boolean;
  execStatus?: 'PENDING' | 'RUNNING' | 'SUCCESS' | 'FAILED' | 'SKIPPED' | 'RETRYING' | 'CANCELLED' | 'TIMED_OUT';
  execDurationMs?: number;
  execAttempt?: number;
  onOpenContextMenu?: (event: React.MouseEvent, nodeId: string) => void;
}

export type FlowCanvasNode = Node<FlowNodeData, 'flowforge'>;

const CATEGORY_STYLES: Record<
  NodeCategory,
  { border: string; badge: string; iconBg: string }
> = {
  trigger: {
    border: 'border-amber-500/40',
    badge: 'text-amber-400',
    iconBg: 'bg-amber-500/10 text-amber-400',
  },
  action: {
    border: 'border-blue-500/40',
    badge: 'text-blue-400',
    iconBg: 'bg-blue-500/10 text-blue-400',
  },
  logic: {
    border: 'border-violet-500/40',
    badge: 'text-violet-400',
    iconBg: 'bg-violet-500/10 text-violet-400',
  },
  output: {
    border: 'border-emerald-500/40',
    badge: 'text-emerald-400',
    iconBg: 'bg-emerald-500/10 text-emerald-400',
  },
};

function renderIcon(iconName: string) {
  const cls = 'h-3.5 w-3.5';
  switch (iconName) {
    case 'Play':
      return <Play className={cls} />;
    case 'Clock':
      return <Clock className={cls} />;
    case 'Webhook':
      return <Webhook className={cls} />;
    case 'Globe':
      return <Globe className={cls} />;
    case 'Shuffle':
      return <Shuffle className={cls} />;
    case 'Braces':
      return <Braces className={cls} />;
    case 'Sparkles':
      return <Sparkles className={cls} />;
    case 'GitFork':
      return <GitFork className={cls} />;
    case 'Filter':
      return <Filter className={cls} />;
    case 'Hourglass':
      return <Hourglass className={cls} />;
    case 'Terminal':
      return <Terminal className={cls} />;
    case 'Database':
      return <Database className={cls} />;
    case 'Github':
      return <Github className={cls} />;
    case 'Sheet':
      return <Sheet className={cls} />;
    case 'Mail':
      return <Mail className={cls} />;
    case 'Send':
      return <Send className={cls} />;
    case 'ShieldCheck':
      return <ShieldCheck className={cls} />;
    default:
      return <Globe className={cls} />;
  }
}

function getConfigSummary(
  nodeType: string,
  config: Record<string, unknown>,
  hasError?: boolean,
  hasWarning?: boolean,
): string {
  switch (nodeType) {
    case 'schedule_trigger':
      return describeCronSchedule(
        String(config.cron ?? '0 8 * * *'),
        normalizeTimezone(String(config.timezone ?? 'UTC')),
      );
    case 'webhook_trigger':
      return `${String(config.method ?? 'POST')} ${String(config.path ?? '/hooks')}`;
    case 'http_request': {
      const url = String(config.url ?? '').trim();
      return url ? `${String(config.method ?? 'GET')} ${url.slice(0, 32)}` : 'Needs Endpoint URL';
    }
    case 'ai_text_processor':
      return `${String(config.model ?? 'gemini-3.5-flash-lite')}`;
    case 'github_list_issues':
    case 'github_get_repo':
    case 'github_list_prs':
    case 'github_get_pr':
    case 'github_list_commits': {
      const owner = String(config.owner ?? '').trim();
      const repo = String(config.repo ?? '').trim();
      return owner && repo ? `${owner}/${repo}` : 'Needs Owner / Repo';
    }
    case 'google_sheets_append_row':
    case 'google_sheets_upsert_row':
    case 'google_sheets_read_range':
    case 'google_sheets_update_cells': {
      const sid = String(config.spreadsheetIdOrUrl ?? '').trim();
      return sid ? String(config.range ?? 'Sheet1!A:Z') : 'Needs Spreadsheet ID';
    }
    case 'gmail_create_draft':
    case 'gmail_send_message': {
      const to = String(config.to ?? '').trim();
      const subject = String(config.subject ?? '').trim();
      return to && subject ? `To: ${to}` : 'Needs Recipient / Subject';
    }
    case 'telegram_send_message': {
      const chatId = String(config.chatId ?? '').trim();
      return chatId ? `Chat ${chatId}` : 'Needs Chat ID';
    }
    case 'if_else':
      return `${String(config.leftOperand ?? '')} ${String(config.operator ?? 'equals')} ${String(config.rightOperand ?? '')}`;
    case 'filter':
      return `${String(config.field ?? '')} ${String(config.operator ?? 'equals')} ${String(config.value ?? '')}`;
    case 'delay':
      return `Wait ${String(config.duration ?? 5)} ${String(config.unit ?? 'seconds')}`;
    case 'save_result':
      return `${String(config.resultName ?? 'output')} (${String(config.format ?? 'json')})`;
    case 'data_generator':
      return `${String(config.recordCount ?? 10)} records (batch ${String(config.batchSize ?? 500)})`;
    case 'assert_data':
      return Number(config.expectedCount ?? -1) >= 0
        ? `Expect ${String(config.expectedCount)} records`
        : 'Validate schema & uniqueness';
    default:
      return hasError || hasWarning ? 'Needs setup' : 'Ready';
  }
}

export const FlowForgeNode = React.memo(function FlowForgeNode({
  id,
  data,
  selected,
}: NodeProps<FlowCanvasNode>) {
  const def = getNodeDefinition(data.nodeType);
  const style = CATEGORY_STYLES[data.category] ?? CATEGORY_STYLES.action;
  const inputs = def?.inputs ?? [];
  const outputs = def?.outputs ?? [];

  return (
    <div
      onContextMenu={(e) => {
        if (data.onOpenContextMenu) {
          e.preventDefault();
          data.onOpenContextMenu(e, id);
        }
      }}
      className={`min-w-[220px] max-w-[260px] rounded-lg border bg-[var(--surface)] shadow-sm transition-all ${
        data.execStatus === 'RUNNING' || data.execStatus === 'RETRYING'
          ? 'border-violet-400 ring-2 ring-violet-500/40'
          : data.execStatus === 'SUCCESS'
            ? 'border-emerald-500/70'
            : data.execStatus === 'FAILED' || data.execStatus === 'TIMED_OUT'
              ? 'border-rose-500/80'
              : data.execStatus === 'SKIPPED' || data.execStatus === 'CANCELLED'
                ? 'border-[var(--border)] opacity-55'
                : selected
                  ? 'border-violet-500 ring-2 ring-violet-500/30'
                  : data.hasError
                    ? 'border-rose-500/70'
                    : style.border
      }`}
    >
      {/* Input Handles */}
      {inputs.map((port, idx) => (
        <Handle
          key={port.id}
          id={port.id}
          type="target"
          position={Position.Left}
          style={{ top: inputs.length === 1 ? '50%' : `${30 + idx * 24}%` }}
          className="!h-2.5 !w-2.5 !border-2 !border-[var(--surface)] !bg-zinc-400 hover:!bg-violet-400"
        />
      ))}

      {/* Header */}
      <div className="flex items-center justify-between gap-2 border-b border-[var(--border)] px-3 py-2">
        <div className="flex items-center gap-2 overflow-hidden">
          <div className={`flex h-6 w-6 shrink-0 items-center justify-center rounded ${style.iconBg}`}>
            {renderIcon(def?.icon ?? 'Globe')}
          </div>
          <div className="min-w-0">
            <p className="truncate text-xs font-medium text-[var(--text)]">{data.label}</p>
            <p className={`truncate text-[10px] font-medium uppercase tracking-wider ${style.badge}`}>
              {data.nodeType}
            </p>
          </div>
        </div>
        {(data.hasError || data.hasWarning) && (
          <AlertTriangle
            className={`h-3.5 w-3.5 shrink-0 ${data.hasError ? 'text-rose-400' : 'text-amber-400'}`}
          />
        )}
      </div>

      {/* Body */}
      <div className="px-3 py-2">
        <p className="truncate text-[11px] text-[var(--text-muted)]">
          {getConfigSummary(data.nodeType, data.config, data.hasError, data.hasWarning)}
        </p>
        {data.execStatus && (
          <div className="mt-1.5 flex items-center justify-between text-[10px]">
            <span
              className={`font-medium ${
                data.execStatus === 'SUCCESS'
                  ? 'text-emerald-400'
                  : data.execStatus === 'FAILED' || data.execStatus === 'TIMED_OUT'
                    ? 'text-rose-400'
                    : data.execStatus === 'RUNNING' || data.execStatus === 'RETRYING'
                      ? 'text-violet-400'
                      : 'text-[var(--text-muted)]'
              }`}
            >
              {data.execStatus}
              {data.execAttempt && data.execAttempt > 1 ? ` (attempt ${data.execAttempt})` : ''}
            </span>
            {data.execDurationMs !== undefined && (
              <span className="text-[var(--text-muted)]">{data.execDurationMs} ms</span>
            )}
          </div>
        )}
        {outputs.length > 1 && (
          <div className="mt-2 flex justify-end gap-2 text-[10px] text-[var(--text-muted)]">
            {outputs.map((out) => (
              <span key={out.id} className="rounded bg-[var(--surface-elevated)] px-1.5 py-0.5">
                {out.label}
              </span>
            ))}
          </div>
        )}
      </div>

      {/* Output Handles */}
      {outputs.map((port, idx) => (
        <Handle
          key={port.id}
          id={port.id}
          type="source"
          position={Position.Right}
          style={{
            top: outputs.length === 1 ? '50%' : idx === 0 ? '36%' : '70%',
          }}
          className="!h-2.5 !w-2.5 !border-2 !border-[var(--surface)] !bg-violet-400 hover:!bg-violet-300"
        />
      ))}
    </div>
  );
});
