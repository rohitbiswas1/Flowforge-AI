# FlowForge AI — Self-Hosting & Production Deployment Guide

---

## 1. Development vs. Production Environments

- **Local Development (8 GB RAM MacBook):** Uses `docker-compose.yml` (PostgreSQL + Redis with tight memory caps) and `.env`, running `apps/api` (`RUN_WORKER_IN_PROCESS=true`) and `apps/web` locally.
- **Production Self-Hosting:** Uses `docker-compose.prod.yml`, `.env.production` (from `.env.production.example`), separate `api`, `worker`, `web`, `postgres`, `redis`, and `caddy` containers with persistent volumes and automatic HTTPS TLS.

---

## 2. Production Environment Setup

1. Copy `.env.production.example` to `.env.production`:
   ```bash
   cp .env.production.example .env.production
   ```
2. Generate strong 64-character hex secrets for `AUTH_SECRET` and `ENCRYPTION_KEY`:
   ```bash
   openssl rand -hex 32
   openssl rand -hex 32
   ```
3. Set `FLOWFORGE_DOMAIN`, `ACME_EMAIL`, `NEXTAUTH_URL`, `NEXT_PUBLIC_APP_URL`, `API_URL`, and `CORS_ORIGIN` to your `https://` domain.
   > In `NODE_ENV=production`, `apps/api/src/config/env.ts` strictly enforces non-default secrets, `DATABASE_URL`, `REDIS_URL`, and `https://` URLs (unless `ALLOW_INSECURE_LOCAL_PROD=true` is explicitly set for local Docker verification).

---

## 3. Starting the Production Stack (Docker Compose)

```bash
docker compose -f docker-compose.prod.yml up -d --build
```

The API image (`deploy/Dockerfile.api`) executes `scripts/start-api.sh`, which runs Prisma schema migrations (`prisma migrate deploy`) with `set -eu` before starting `apps/api/dist/index.js`. You can also verify/re-run migrations manually:

```bash
docker compose -f docker-compose.prod.yml exec api npx prisma migrate deploy --schema=packages/database/prisma/schema.prisma
```

Verify readiness:
- API liveness: `GET /health`
- API readiness (checks PostgreSQL `SELECT 1` and Redis `PING`): `GET /health/ready`

---

## 4. Render API Deployment (`render.yaml`) & Exact Start Command

FlowForge's managed Render Blueprint is defined in `render.yaml` alongside `deploy/Dockerfile.api` and `scripts/start-api.sh`.

- **Render Blueprint / Docker Start Command (`dockerCommand`):**
  ```sh
  ./scripts/start-api.sh
  ```
- **Render Node Web Service Start Command (if configured manually without Docker):**
  ```sh
  npx prisma migrate deploy --schema=packages/database/prisma/schema.prisma && node apps/api/dist/index.js
  ```
- **Build Command (manual Node Web Service):**
  ```sh
  npm ci && npm run build --workspace=@flowforge/shared && npm run build --workspace=@flowforge/database && npm run build --workspace=@flowforge/api
  ```

`scripts/start-api.sh` sets `set -eu` so if `prisma migrate deploy` fails (e.g., unreachable database or failed migration), the container exits non-zero loudly and never serves HTTP traffic against a stale database schema. Set `API_PORT` (defaulting to Render's injected `PORT` or `4000`) and configure `AUTH_SECRET`, `ENCRYPTION_KEY`, `DATABASE_URL`, `REDIS_URL`, `API_URL`, `APP_URL`, and `CORS_ORIGIN`.

---

## 5. Reverse Proxy & Automatic TLS (`deploy/Caddyfile`)

Caddy 2 terminates TLS automatically using Let's Encrypt (`ACME_EMAIL`) and sets security headers (`Strict-Transport-Security`, `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`).
- `/api/v1/*` and `/health*` route to `api:4000`
- All other routes (including Next.js Auth.js & BFF `/api/backend/*`) route to `web:3000`

---

## 6. Automated Backups & Restoration

- **Backup (compressed `pg_dump` with 14-day retention):**
  ```bash
  ./scripts/backup-db.sh ./backups 14
  ```
- **Cron example (daily at 02:00 UTC):**
  ```cron
  0 2 * * * cd /opt/flowforge-ai && ./scripts/backup-db.sh /var/backups/flowforge 14 >> /var/log/flowforge-backup.log 2>&1
  ```
- **Restore:**
  ```bash
  CONFIRM_RESTORE=yes ./scripts/restore-db.sh ./backups/flowforge-YYYYMMDDTHHMMSSZ.sql.gz
  ```

---

## 7. Graceful Shutdown

Both `apps/api` (`index.ts`) and `worker` (`worker.ts`) handle `SIGINT` and `SIGTERM` by stopping the BullMQ worker, closing queue/Redis event bus connections, disconnecting Prisma, and exiting cleanly within a 10-second timeout.
