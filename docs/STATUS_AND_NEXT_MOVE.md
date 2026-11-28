# FlowForge AI — Current Status & Next Move

**Tagline:** *Automate Anything. Code Nothing.*
**Last Updated:** November 28, 2026
**Current Milestone:** Phase 4 Complete (Custom DAG Workflow Execution Engine)

---

## 1. Completed Milestones (Phases 1–4)

- **Phase 1 — Research, Architecture & Monorepo:** Competitive research ([RESEARCH.md](RESEARCH.md)), system architecture ([ARCHITECTURE.md](ARCHITECTURE.md)), npm workspaces monorepo (`@flowforge/shared`, `@flowforge/database`, `@flowforge/api`, `@flowforge/web`).
- **Phase 2 — Database, Auth & Core UI:** 17-model Prisma schema on PostgreSQL 16, Auth.js v5 + Next.js BFF proxy, workspace RBAC (`OWNER`, `ADMIN`, `EDITOR`, `VIEWER`), AES-256-GCM credentials, and 13 core pages.
- **Phase 3 — Visual Workflow Editor:** Typed 12-node registry, O(V + E) graph validation, portable JSON `1.0` format, optimistic concurrency drafts (`revision`), immutable version snapshots, and lazy-loaded `@xyflow/react` editor.
- **Phase 4 — Custom DAG Workflow Execution Engine:**
  - Original DAG execution engine ([EXECUTION_ENGINE.md](EXECUTION_ENGINE.md)) with parallel node execution, conditional branching, timeouts, exponential backoff retries, and cancellation.
  - All 12 working node executors, eval-free expression system ([EXPRESSION_SYNTAX.md](EXPRESSION_SYNTAX.md)), SSRF protection ([SECURITY.md](SECURITY.md)), Redis + BullMQ job queues ([QUEUE_ARCHITECTURE.md](QUEUE_ARCHITECTURE.md)), cron scheduling, authenticated webhooks, and live SSE streaming in the editor & `/executions/[id]`.

---

## 2. Next Move: Phase 5 — AI Workflow Generation

Once approved, Phase 5 will add natural-language workflow generation powered by Google Gemini:

1. **Natural Language to Workflow JSON (`apps/api/src/ai/`):**
   - Configurable Gemini model selection (`gemini-2.5-flash` / `gemini-2.5-pro`).
   - Progressive support for **English**, **Hindi**, and **Bengali** prompts.
   - Strict Zod validation against `WorkflowGraphSchema` and `NODE_REGISTRY` before any workflow is rendered.
2. **Safe Review & Credential Prompting:**
   - Display AI-generated workflows on the visual canvas as drafts.
   - Identify missing credentials or parameters and prompt the user to configure them.
   - Never auto-activate or auto-execute unreviewed AI-generated workflows.
