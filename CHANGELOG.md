# Changelog

All notable changes to FlowForge AI are documented in this file.

## [0.3.1] — 2027-01-01 (Admin API, Telemetry & Production Fixes)

### Added
- **Server-Only Admin API (`/api/v1/admin/*`)**:
  - Added `apps/api/src/middleware/admin-auth.ts` (`ADMIN_API_SECRET` constant-time SHA-256 `timingSafeEqual` verification), `apps/api/src/routes/admin.ts` (rate-limited at 60 req/min in prod + server-side `AuditLog` tracking), and `apps/api/src/services/admin-analytics.ts`.
  - Endpoints: `GET /stats`, `GET /users` (search, provider/test filters, sorting, pagination), `GET /users/:userId` (identity, activity, device/network, workspaces, workflow metadata, recent 20 executions, integration status, AI usage windows/model breakdown/quota, plan), `GET /users/export.csv` (with formula-injection neutralization), `DELETE /users/:userId`, and `POST /users/delete-test` (restricted to flagged test/`@example.com`/`.local`/`.test` accounts).
- **Database Migrations & Privacy-Safe Telemetry**:
  - Added `packages/database/prisma/migrations/20261230043000_add_user_login_tracking/migration.sql` (`User.lastLoginAt`, `User.loginCount`, `User.lastLoginProvider`).
  - Added `packages/database/prisma/migrations/20270101091000_add_user_activity_and_profile_fields/migration.sql` (`User.lastActiveAt`, signup attribution fields, plan fields, `isTestAccount`, `UserActivityEvent` table, and idempotent backfill for pre-existing active users).
  - Added `packages/shared/src/telemetry.ts` and `apps/api/src/services/user-activity.ts` (parses device/OS/browser/language/approx location, stores truncated `/24` or `/48` IP prefixes and 16-char HMAC-SHA256 IP hashes only, never raw IPs, with 90-day event retention).
- **Integration & Unit Tests**: Added `apps/api/src/admin.test.ts`.

### Fixed
- **Login & Active Session Tracking**: Tracked `lastLoginAt`, `lastActiveAt`, `loginCount`, and `lastLoginProvider` across NextAuth (`apps/web/src/auth.ts`) and API login (`apps/api/src/routes/auth.ts`); added throttled (max once/15min) `lastActiveAt` updates and missing-login backfill in `requireAuth` (`apps/api/src/middleware/auth.ts`); updated `Active Users (7d)` to include both recent logins and active sessions.
- **Credential Auto-Binding & Usage Counts**: Added `apps/api/src/services/credential-binding.ts` to auto-bind matching `HEALTHY` credentials across workflows, templates, AI drafts, OAuth connects, audits, and editor load; fixed `workflowsUsingCount` on `GET /credentials` to reflect active workflow graphs; cleared resolved `WORKFLOW_PAUSED_INVALID` dashboard alerts; and added one-click per-node **Select credential -> Apply Credential** fixes in Workflow Doctor (`packages/shared/src/doctor.ts`, `apps/api/src/services/workflow-doctor.ts`, `apps/web/src/components/editor/doctor-simulation-modals.tsx`, `apps/web/src/components/editor/workflow-editor.tsx`).
- **Nonsense Prompt Guidance**: Updated `packages/shared/src/ai.ts`, `apps/api/src/ai/workflow-generator.ts`, and `apps/web/src/components/ai/ai-workflow-modal.tsx` so short/gibberish prompts show friendly `422 PROMPT_UNCLEAR` guidance without creating a draft.
- **Gemini Model Dropdown**: Tightened `isTextCapableGeminiModel` and `FALLBACK_GEMINI_MODELS` in `apps/api/src/ai/gemini-client.ts` and `apps/api/src/routes/ai.ts` to include only verified stable text/JSON Gemini models (`gemini-3.5-flash-lite` default) and exclude `gemini-4-*`, `gemini-omni-*`, codenames (`helium`, `carbon`, `hydrogen`, `neon`, `argon`), and unverified previews.
- **Privacy Policy**: Updated `apps/web/src/app/privacy/page.tsx` with operational telemetry, truncated/hashed IP handling, signup attribution, and retention disclosures.

## [0.3.0] — 2026-11-29 (Phases 6–8)

### Fixed (Phase 8.1 Audit)
- Stripped Prisma `?schema=...` query parameters from `DATABASE_URL` in `scripts/backup-db.sh` and `scripts/restore-db.sh` so `pg_dump` and `psql` execute cleanly against Prisma connection strings.
- Added `dump.rdb` to `.gitignore` and untracked local Redis snapshot file.
- Updated `README.md`, `PROGRESS.md`, `docs/STATUS_AND_NEXT_MOVE.md`, and added `docs/FINAL_PROJECT_AUDIT.md`.

### Added
- **Phase 8 (Security Hardening, Production Deployment & Release Readiness):**
  - Production `deploy/Dockerfile.api`, `deploy/Dockerfile.web`, `docker-compose.prod.yml`, `deploy/Caddyfile` (TLS + security headers), and `.env.production.example`.
  - Strict production environment validation (`validateEnv`), `/health/ready` DB + Redis readiness probe, and graceful `SIGINT`/`SIGTERM` shutdown with Prisma disconnect and timeout guards.
  - Automated PostgreSQL backup (`scripts/backup-db.sh`) and restore (`scripts/restore-db.sh`) scripts.
  - GitHub Actions CI pipeline (`.github/workflows/ci.yml`), issue/PR templates, `docs/DEPLOYMENT.md`, `CONTRIBUTING.md`, `SECURITY.md`, and `docs/PRODUCTION_READINESS_AUDIT.md`.
- **Phase 7 (Workflow Doctor, Simulation & Observability):**
  - Static + runtime `Workflow Doctor` diagnostics, dry-run `Workflow Simulator`, schema-aware `Intelligent Data Mapping`, redacted AI Repair with diff preview and Privacy Mode consent, real-DB Execution Analytics (`/analytics`), English/Hindi/Bengali Workflow Explainer & Cost Estimator, and in-app failure notifications (`Notification` model).
- **Phase 6 (External Integrations & Bulk Reliability):**
  - Modular integration registry (34 total nodes including `data_generator` and `assert_data`), GitHub, Google Sheets (`append`, `first_empty_row`, `explicit_range`, `verifyWrite`, live-sheet `DeduplicationRecord` reconciliation), Gmail, Telegram, HTTP API, Google OAuth 2.0 + PKCE with auto-refresh, and secure Account Email Change & Google Linking.

## [0.2.0] — 2026-11-28 (Phases 3–5)
- Visual React Flow editor with undo/redo, copy/paste, auto-save, optimistic concurrency, and immutable versions.
- Custom DAG execution engine with BullMQ + Redis, cron schedules, webhooks, SSE streaming, and SSRF guard.
- Gemini AI Workflow Generator & Conversational Editor (English, Hindi, Bengali).

## [0.1.0] — 2026-11-28 (Phases 1–2)
- Monorepo initialization, Prisma PostgreSQL schema, Auth.js v5 + BFF proxy, workspace RBAC, and AES-256-GCM credentials vault.
