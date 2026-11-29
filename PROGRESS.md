# FlowForge AI — Development Progress

## Phase 1: Research, Architecture & Project Initialization
- [x] Inspect workspace and development environment
- [x] Research existing automation platforms (n8n, Zapier, Make) and create `docs/RESEARCH.md`
- [x] Design system architecture and create `docs/ARCHITECTURE.md`
- [x] Create root `LICENSE` (MIT), `.env.example`, and `PROGRESS.md`
- [x] Initialize npm workspaces monorepo (`packages/shared`, `apps/api`, `apps/web`)
- [x] Configure TypeScript, ESLint, Prettier, and Docker Compose
- [x] Implement initial application foundation (`shared`, `api` health + config, `web` Next.js shell)
- [x] Verify lint, typecheck, build, and local startup

## Phase 2: Dashboard, Authentication & Database
- [x] Prisma schema for all core models + migrations + seed data
- [x] Auth.js authentication & workspace isolation
- [x] Dashboard shell, collapsible sidebar, dark/light theme, command palette, core pages

## Phase 3: Visual Workflow Editor
- [x] React Flow infinite canvas, mini-map, zoom/pan, drag-and-drop nodes
- [x] Node search, config panel, undo/redo, copy/paste, auto-save, JSON import/export, shortcuts
- [x] Typed 12-node registry, O(V+E) graph validation, immutable version snapshots & restore

## Phase 4: Custom Workflow Execution Engine
- [x] Topological sort, cycle detection, dependency resolution, branching & merge semantics
- [x] Timeouts, exponential backoff retries, cancellation, SSE live indicators, BullMQ + Redis
- [x] Initial 12 working node executors, safe expression system, SSRF guard, scheduling & webhooks

## Phase 5: AI Workflow Generation
- [x] Gemini API integration with configurable model selection & model verification
- [x] Natural language to validated workflow JSON (English, Hindi, Bengali) + DAG auto-layout
- [x] Conversational workflow editing, missing credential/parameter prompts & draft approval before activation

## Phase 6: External Integrations
- [ ] Modular integration registry (Generic REST API, GitHub, Google Sheets, Gmail, Telegram)

## Phase 7: Workflow Doctor, Simulation & Observability (Completed)
- [x] Workflow Doctor (`diagnoseWorkflow`) detecting invalid configs, unsupported nodes, mapping mismatches, JSON parse failures, AI truncation (`MAX_TOKENS`), missing/expired credentials, rate limits/network errors, invalid Sheets ranges, unexpected record counts, duplicates, revision conflicts, and payload limits
- [x] Workflow Simulator (`simulateWorkflowDag`) dry-run mode preventing external side effects (emails, Telegram, Sheets writes, GitHub mutations, HTTP) with `Simulate` button and modal in Editor
- [x] Intelligent Data Mapping in `NodeInspector` (upstream field extraction, nested objects/arrays, schema-aware click-to-map for plain paths vs templates, type compatibility checks, live executor-accurate preview, missing-field warnings)
- [x] AI-Assisted Workflow Repair (`repairWorkflowWithAi`) with redacted logs, Privacy Mode explicit consent enforcement, diff preview, and manual approval
- [x] Advanced Execution Analytics (`/analytics` + `/dashboard/analytics`) with real DB metrics (avg/median/P95 latency, per-node performance, integration reliability, record throughput, AI token/cost estimates, 14-day trends, failing nodes)
- [x] Multilingual Workflow Explainer & Cost Estimator (`en`, `hi`, `bn`)
- [x] In-app failure notifications (`Notification` model + AppShell bell popover + worker hook)
- [x] 72 / 72 Vitest tests (`15/15` shared, `57/57` API) & 7 / 7 Playwright E2E specs passing
- [x] Documentation: `docs/WORKFLOW_DOCTOR.md`, `docs/SIMULATION.md`, `docs/ARCHITECTURE.md`

## Phase 8.1: Final Verification & Release Audit (Completed)
- [x] Fixed GitHub OAuth `CallbackRouteError` (`unexpected "iss" (issuer) response parameter value` expecting `https://authjs.dev` instead of `https://github.com/login/oauth`) by setting `issuer: 'https://github.com/login/oauth'` on the `GitHub` provider in `apps/web/src/auth.ts`, plus Playwright regression test (`apps/web/e2e/github-oauth.spec.ts`)
- [x] Full repository, auth, security, reliability, performance, and frontend audit documented in `docs/FINAL_PROJECT_AUDIT.md`
- [x] Fixed `pg_dump`/`psql` URI `?schema=` incompatibility in `scripts/backup-db.sh` and `scripts/restore-db.sh` and verified end-to-end backup/restore on an isolated test database
- [x] Ignored and untracked `dump.rdb` in `.gitignore`; updated `README.md`, `CHANGELOG.md`, and release checklist
- [x] Verified `npm run build`, `typecheck`, `lint`, `78 / 78` Vitest tests, `7 / 7` Playwright E2E specs, production `NODE_ENV=production` startup, `/health/ready`, `SIGTERM` graceful shutdown, and 199–10,000 record benchmarks

## Phase 8: Security Hardening, Production Deployment & Release Readiness (Completed)
- [x] Strict production environment validation (`validateEnv`), `/health/ready` DB + Redis readiness probe, and graceful `SIGINT`/`SIGTERM` shutdown (`index.ts`, `worker.ts`)
- [x] Production `deploy/Dockerfile.api`, `deploy/Dockerfile.web`, `docker-compose.prod.yml`, `deploy/Caddyfile` (TLS + security headers), and `.env.production.example`
- [x] Automated PostgreSQL backup & restore scripts (`scripts/backup-db.sh`, `scripts/restore-db.sh`)
- [x] GitHub Actions CI/CD pipeline (`.github/workflows/ci.yml`), issue/PR templates, `docs/DEPLOYMENT.md`, `CONTRIBUTING.md`, `SECURITY.md`, `CHANGELOG.md`, and `docs/PRODUCTION_READINESS_AUDIT.md`
- [x] Lightweight 8 GB RAM MacBook local dev setup (`docker-compose.yml`, `.env`) preserved untouched

## Phase 6 — External Integrations & Reliability Upgrades (Completed)
- [x] Modular integration registry (`INTEGRATION_DEFINITIONS`) & 34 total registered nodes (14 core + 20 integration)
- [x] Generic REST API, GitHub (7 nodes), Google OAuth 2.0 + PKCE, Google Sheets (5 nodes), Gmail (5 nodes), Telegram (3 nodes)
- [x] Secure account email change & Google account linking (`Settings → Account`)
- [x] Persistent `DeduplicationRecord` SHA deduplication, `YYYY-MM-DD` date normalization, explicit `columnOrder` / `includeHeaders`, empty dataset no-op handling, and execution metrics (`fetched`, `processed`, `inserted`, `skipped`, `failed`)
- [x] Google Sheets `insertionMode` (`append`, `first_empty_row` ignoring empty formatted/cleared rows, `explicit_range`), live-sheet `DeduplicationRecord` reconciliation (purging stale keys when sheets are cleared, column-targeted key matching ignoring dropdown placeholders, in-batch & missing-key handling), API + readback write verification (`verifyWrite`), and proactive Google OAuth token auto-refresh (`forceRefresh`, 2-minute buffer, revoked-token diagnostics)
- [x] Native `data_generator` node (deterministic 1–10,000 records in bounded batches, no `eval`, respects `maxPayloadBytes`) and `assert_data` node (exact/min count, required fields, uniqueness checks, fails execution on violation)
- [x] AI Workflow Generator compact `data_generator` / `assert_data` guidance, `finishReason` truncation detection (`MAX_TOKENS`), and optional structured `responseSchema` support
- [x] 66 / 66 Vitest tests (including 1, 199, 500, 1,000, and 10,000-record generator benchmarks) & 6 / 6 Playwright E2E specs passing
