# FlowForge AI — System Architecture

**Tagline:** *Automate Anything. Code Nothing.*

---

## 1. Architectural Principles

1. **Modular Monorepo, Zero Unnecessary Microservices:**
   - Designed to run comfortably on an **8 GB RAM MacBook** during local development.
   - Two lightweight runtime processes (`apps/web` for Next.js UI and `apps/api` for Express + BullMQ worker/API) backed by PostgreSQL and Redis.
2. **Engine-First Independence:**
   - The DAG workflow execution engine (`apps/api/src/engine`) is 100% deterministic and operates independently of any AI service.
3. **Strict Schema & Security Boundaries:**
   - All workflow definitions, node configs, API payloads, and AI-generated outputs are validated with **Zod** (`packages/shared`).
   - Credentials are encrypted at rest (AES-256-GCM) and never exposed to the frontend or plaintext logs.
4. **Extensibility via Node & Integration Registries:**
   - Nodes and third-party integrations register through a typed plugin-like interface so new capabilities can be added without modifying core engine logic.

---

## 2. Monorepo Structure

```text
flowforge-ai/
├── apps/
│   ├── web/                  # Next.js (App Router), Tailwind CSS, shadcn/ui, React Flow
│   └── api/                  # Express API, BullMQ workers, DAG Engine, Prisma, AI service
├── packages/
│   └── shared/               # Shared TypeScript types, Zod schemas, node/integration contracts
├── docs/                     # Architecture, Research, API, Node Dev, Roadmap, Deployment
├── prisma/                   # (Inside apps/api/prisma) Schema, migrations, seed scripts
├── docker-compose.yml        # PostgreSQL + Redis (+ optional app containers)
├── .env.example              # Environment variable placeholders
├── PROGRESS.md               # Milestone tracking
└── package.json              # npm workspaces root
```

---

## 3. Component Architecture

```mermaid
flowchart LR
    User["User Browser (Next.js + React Flow)"] -->|HTTPS / REST / SSE| API["Express API Server"]
    API -->|Auth.js / JWT| DB[("PostgreSQL (Prisma)")]
    API -->|Enqueue Jobs| Redis[("Redis + BullMQ")]
    Worker["BullMQ Worker Process"] -->|Dequeue & Execute| Engine["DAG Execution Engine"]
    Engine -->|Read/Write State| DB
    Engine -->|Emit Live Events| Redis
    Redis -->|Pub/Sub| API
    API -->|SSE Stream| User
    API -->|Prompt + Strict Schema| Gemini["Gemini API (Configurable Model)"]
    Engine -->|Outbound HTTP (SSRF Guarded)| External["External APIs & Integrations"]
```

---

## 4. Core Subsystems

### 4.1 Frontend (`apps/web`)
- **Framework:** Next.js (App Router) + TypeScript + Tailwind CSS.
- **Visual Canvas:** Lazy-loaded (`next/dynamic`, `ssr: false`) `@xyflow/react` (React Flow) editor with infinite canvas, zoom/pan, mini-map, `React.memo` custom node cards, bounded undo/redo history stack (50 entries), copy/paste preserving internal edges, keyboard shortcuts, debounced auto-save (1.5s) with optimistic concurrency (`revision`), and portable JSON import/export.
- **Global UX:** Collapsible sidebar, `Cmd+K` command palette, dark/light theme support, accessible controls.

### 4.2 Backend API & Worker (`apps/api`)
- **HTTP Server:** Express with TypeScript, Zod request validation, rate limiting, CORS, and Helmet security headers.
- **Real-Time Updates:** Server-Sent Events (SSE) endpoint streaming execution status, node start/success/error events, and redacted logs to the editor and execution history views.
- **Job Queue:** BullMQ on Redis for asynchronous workflow runs, cron/interval schedule triggers, and retry backoff scheduling.

### 4.3 Custom DAG Execution Engine (`apps/api/src/engine`)
- **Graph Validation:**
  - Validates node existence, port compatibility, and **cycle detection** using Kahn's algorithm / DFS three-color marking.
- **Topological Execution:**
  - Resolves dependencies and executes nodes in valid topological order.
  - Supports **conditional branching** (`if/else`, `filter`) by propagating branch activation flags so skipped branches do not execute downstream nodes unless another active path converges.
- **Reliability & Controls:**
  - Per-node and per-workflow execution timeouts (`AbortController`).
  - Automatic retries with exponential backoff and jitter.
  - Execution cancellation via Redis cancellation signals.
  - Idempotency keys for supported trigger/action operations.
  - Secret redaction before persisting `NodeExecution` logs.

### 4.4 AI Subsystem (`apps/api/src/ai`)
- **Provider:** Google Gemini API with configurable model selection (e.g., `gemini-2.5-flash`, `gemini-2.5-pro`).
- **Safety Guarantees:**
  - Structured JSON output validated strictly against `WorkflowGraphSchema` (Zod).
  - Prompt-injection defenses: user natural-language prompts are isolated from system instructions, and generated workflows are **never** auto-activated or executed without user review.
  - **Privacy Mode:** Workflows marked private bypass external AI calls completely.
- **Features:** Natural-language workflow builder (English, Hindi, Bengali), AI Workflow Doctor (`services/workflow-doctor.ts`), AI-assisted diff-preview repair, Cost Estimator & Multilingual Workflow Explainer (`services/workflow-explainer.ts`), and Workflow Simulator (`engine/simulator.ts`).
- **Observability & Notifications:** Workspace analytics (`services/analytics.ts`) computing percentiles, record throughput, and integration reliability from `Execution` / `NodeExecution` (excluding `isSimulation: true` runs), plus in-app failure notifications (`Notification` model).

### 4.5 Security & Session Architecture
- **Authentication (Auth.js v5 + BFF Proxy):**
  - `apps/web` runs Auth.js (`next-auth` v5) with `PrismaAdapter`, `Credentials` (bcryptjs), and optional `Google`/`GitHub` OAuth providers.
  - Session state is stored in HTTP-only encrypted session cookies (`strategy: 'jwt'`). Edge middleware (`src/middleware.ts`) uses an Edge-safe `auth.config.ts` split without Prisma/Node crypto imports.
  - Browser requests to backend resources route through the Next.js BFF proxy (`/api/backend/[...path]`), which verifies the Auth.js session server-side, mints a short-lived (2-minute) HS256 JWT signed with `AUTH_SECRET`, and forwards it to `apps/api`.
  - `apps/api` verifies the HS256 JWT via `jose` (`requireAuth`) and enforces workspace membership & RBAC (`requireWorkspaceRole`). Neither `AUTH_SECRET` nor raw API tokens are ever exposed to client-side JavaScript.
- **Workspace Isolation:** Every database query is scoped by `workspaceId` verified against the authenticated user's `WorkspaceMember` record (`OWNER`, `ADMIN`, `EDITOR`, `VIEWER`).
- **Credential Encryption:** AES-256-GCM authenticated encryption using server-side `ENCRYPTION_KEY`; plaintext secrets exist only in memory during node execution and are never returned by API responses.
- **SSRF Protection:** HTTP Request node resolves DNS and blocks private/loopback/link-local IP ranges (`127.0.0.0/8`, `10.0.0.0/8`, `169.254.0.0/16`, `172.16.0.0/12`, `192.168.0.0/16`, `::1`, `fc00::/7`) before making outbound requests.
- **Audit Logging:** Security-sensitive events (logins, credential access/changes, workflow activations, AI repairs) are recorded in `AuditLog`.

---

## 5. Memory Optimization for 8 GB RAM Development

- Single Node.js API process can run BullMQ workers in-process during local development (`RUN_WORKER_IN_PROCESS=true`), avoiding extra Node processes.
- Execution payloads stored for UI inspection are size-capped/truncated beyond configurable thresholds.
- PostgreSQL and Redis run via lightweight Docker Compose or local Homebrew services with modest memory limits.
