# FlowForge AI — Final Project Audit (Phase 8.1)

**Date:** 2026-11-29  
**Version:** `v0.3.0` (audited on `main` post-commit `99df2a2`)  
**Host Environment:** macOS (Apple Silicon, 8 GB RAM), Node.js `v26.13.1`, PostgreSQL 16, Redis 8.12 (`redis-server`)

---

## 1. Overall Production Readiness

**Verdict: Ready for controlled self-hosted deployment**, subject to provisioning external hosting/DNS, updating production OAuth redirect URIs, reviewing `npm audit` dependency upgrades, and noting two intentional scope boundaries (no mid-execution `PAUSED` state and no outbound SMTP mailer for production email-change verification).

---

## 2. Repository & Feature Verification (Phases 1–8)

- **Source Scan:** Zero `TODO`, `FIXME`, `PLACEHOLDER`, or unimplemented `stub` markers found in non-test source files under `apps/` and `packages/`.
- **Core & Integration Nodes:** All 14 core node executors (`manual_trigger`, `schedule_trigger`, `webhook_trigger`, `http_request`, `data_transform`, `json_parser`, `ai_text_processor`, `if_else`, `filter`, `delay`, `console_output`, `save_result`, `data_generator`, `assert_data`) and 20 integration nodes across `google_sheets`, `gmail`, `github`, `telegram`, and `http_api` are registered in `EXECUTOR_REGISTRY` / `isIntegrationNodeType`.
- **Bugs Found & Fixed During Audit:**
  1. **`scripts/backup-db.sh` & `scripts/restore-db.sh`:** Passing a Prisma-style `DATABASE_URL` containing `?schema=public` caused `pg_dump: error: invalid URI query parameter: "schema"`. Fixed both scripts to strip `schema=...` query parameters before invoking `pg_dump` / `psql`, then verified full backup + `gzip -t` + drop + restore + readback on an isolated `flowforge_backup_test` database.
  2. **Tracked `dump.rdb`:** Added `dump.rdb` to `.gitignore` and untracked it with `git rm --cached dump.rdb`.
  3. **`README.md`:** Updated outdated `(Roadmap)` heading, added Redis 7 prerequisite, and linked `FINAL_PROJECT_AUDIT.md`, `DEPLOYMENT.md`, `WORKFLOW_DOCTOR.md`, `SIMULATION.md`, `CONTRIBUTING.md`, and `SECURITY.md`.

---

## 3. Authentication & Security Audit

- **Verified Controls:**
  - Email/password registration and login (`bcrypt`, Auth.js v5 `Credentials` + `PrismaAdapter`).
  - Google and GitHub OAuth provider configuration verified live via `GET http://localhost:3000/api/auth/providers-status` -> `{"providers":{"google":true,"github":true}}`. Interactive browser OAuth consent requires manual user sign-in.
  - Workspace RBAC (`OWNER`, `ADMIN`, `EDITOR`, `VIEWER`) and cross-workspace isolation verified via Vitest (`api.test.ts`, `phase4.test.ts`, `phase6.test.ts`).
  - Secrets excluded from git (`.env` / `.env.production` untracked) and client bundles (`NEXT_PUBLIC_*` contains only optional `NEXT_PUBLIC_API_URL`).
  - `NODE_ENV=production` hides `devVerificationCode` in `apps/api/src/routes/account-email.ts` (`env.NODE_ENV !== 'production'`).
  - AES-256-GCM encryption (`packages/database/src/crypto.ts`), SSRF guard (`apps/api/src/engine/ssrf.ts`), Helmet headers, CORS, `1mb` JSON payload limit, rate limiting (`200 req/min` on `/api`, `120 req/min` on `/api/v1/webhooks`, `15 req/15min` on email-change), and HMAC/Bearer webhook authentication (`crypto.timingSafeEqual` + 5-min replay window).
- **Dependency Audit (`npm audit`):**
  - Full workspace tree (`npm audit`): **15 vulnerabilities** (`4 critical`, `7 high`, `4 moderate`, `0 low`).
  - Production dependencies (`npm audit --omit=dev`): **12 vulnerabilities** (`2 critical`, `7 high`, `3 moderate`, `0 low`), including `@auth/core` / `next-auth` (critical), `next` (moderate), `zod` (high), `@google/genai` (high), `prisma` (high), `postcss` (high), `deepmerge-ts` (high), `effect` (high), `gaxios` (moderate), `uuid` (moderate). Not auto-upgraded to avoid breaking major-version API changes before release; schedule targeted minor/major upgrades in a dedicated dependency PR.

---

## 4. Workflow Execution Reliability

- **Verified Features:**
  - Exponential backoff with jitter (`Math.min(250 * 2 ** (attempt - 1) + Math.random() * 100, 10000)`) bounded by `limits.maxRetryAttempts`.
  - Per-node (`maxNodeDurationMs`) and per-workflow (`maxWorkflowDurationMs`) `AbortController` timeouts.
  - Cooperative cancellation (`POST /:executionId/cancel` + Redis `flowforge:cancel` pub/sub) and execution retry (`POST /:executionId/retry`).
  - Worker crash recovery (`reconcileExecutions` marks stale `RUNNING` > 10 min as `FAILED` and re-enqueues `QUEUED` jobs missing `outboxEnqueuedAt`).
  - Persistent node checkpoints (`prisma.nodeExecution.upsert`), execution-level idempotency (`workspaceId_idempotencyKey` + BullMQ `jobId`), and state transition guards (`assertValidWorkflowTransition`).
- **Scope Limitation:** Mid-execution `PAUSED` / `resume` state is not implemented (`ExecutionStatus` supports `QUEUED`, `RUNNING`, `SUCCESS`, `FAILED`, `CANCELLED`, `TIMED_OUT`; scheduled workflows can be paused/resumed via workflow `ACTIVE`/`INACTIVE` status).

---

## 5. Production Infrastructure Checks

- **Verified Locally:**
  - Production API startup (`NODE_ENV=production ALLOW_INSECURE_LOCAL_PROD=true node apps/api/dist/index.js`) and `validateEnv()` strict rejection of `http://` `API_URL`/`CORS_ORIGIN` when `ALLOW_INSECURE_LOCAL_PROD` is unset.
  - `/health` (`200 OK`) and `/health/ready` (`200 OK`, `{"postgres":"ok","redis":"ok"}`).
  - Standalone worker (`apps/api/dist/worker.js`) graceful `SIGTERM` shutdown (`exit code 0`).
  - `deploy/Dockerfile.api`, `deploy/Dockerfile.web`, `docker-compose.prod.yml`, `deploy/Caddyfile`, and `.github/workflows/ci.yml` statically reviewed.
  - `scripts/backup-db.sh` and `scripts/restore-db.sh` verified end-to-end against an isolated `flowforge_backup_test` database and `bash -n` syntax checked.
- **Local Limitation:** Docker (`docker` CLI) is not installed on this MacBook (`command not found: docker`), so container image builds (`docker compose -f docker-compose.prod.yml build`) could not be executed locally and must run in CI or on the target Docker host.

---

## 6. Performance Measurements (8 GB RAM MacBook)

| Measurement | Observed Result |
| --- | --- |
| Redis RSS | `5,920 KB` (~5.8 MB) |
| Express API RSS (`dist/index.js`) | `92,400 KB` (~90.2 MB) |
| Standalone Worker RSS (`dist/worker.js`) | `98,704 KB` (~96.4 MB) |
| Next.js Production RSS (`next-server v15.5.29`) | `131,952 KB` (~128.9 MB) |
| Total App Stack RSS | ~`321 MB` |
| Next.js Production Startup (`next start`) | `415 ms` |
| Next.js Shared First Load JS | `103 kB` (routes `104–157 kB`) |
| DB Query Latency (`SELECT 1` / `execution.findMany(20)`) | `18.30 ms` / `10.65 ms` |
| Graph Validation (`validateWorkflowGraph`) | `0.19 ms` (10n), `0.32 ms` (50n), `0.98 ms` (100n) |
| DAG Execution (`executeWorkflowDag`) | `0.35 ms` (10n), `1.29 ms` (50n), `3.29 ms` (100n) |
| `data_generator` + `assert_data` Pipeline | `8.74 ms` (199 rec), `7.15 ms` (1,000 rec), `14.14 ms` (5,000 rec), `32.07 ms` (10,000 rec) |

---

## 7. Automated Verification Summary

- `npm run build`: **Passed** (`@flowforge/shared`, `@flowforge/database`, `@flowforge/api`, `@flowforge/web`).
- `npm run typecheck`: **Passed** across all 4 workspaces.
- `npm run lint`: **Passed** across all 4 workspaces.
- `npm test` (Vitest): **78 / 78 passed** (`15/15` `@flowforge/shared`, `63/63` `@flowforge/api`).
- `npm run test:e2e --workspace=@flowforge/web -- --workers=1` (Playwright): **7 / 7 passed** (`20.2s`) against local development-mode API + Next.js production build. (Note: when tested against `NODE_ENV=production` API, 6/7 passed and `account-email.spec.ts` failed as expected because `devVerificationCode` is intentionally suppressed in production.)

---

## 8. Release Checklist

- [x] `npm run build`, `typecheck`, `lint`, Vitest (`78/78`), and Playwright (`7/7`) green
- [x] `LICENSE` (MIT), `CONTRIBUTING.md`, `SECURITY.md`, `CHANGELOG.md`, `README.md` verified
- [x] `.env` and `.env.production` excluded from git; `dump.rdb` untracked
- [ ] Run `docker compose -f docker-compose.prod.yml up -d --build` on target Docker host
- [ ] Configure `.env.production` with live `https://` URLs, OAuth redirect URIs, and 64-hex `ENCRYPTION_KEY` / `AUTH_SECRET`
- [ ] Perform interactive browser verification of Google & GitHub OAuth sign-in
- [ ] Schedule `scripts/backup-db.sh` via cron/systemd timer on the host
