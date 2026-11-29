# Changelog

All notable changes to FlowForge AI are documented in this file.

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
