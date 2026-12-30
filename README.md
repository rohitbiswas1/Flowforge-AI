<div align="center">

# FlowForge AI

### Automate Anything. Code Nothing.

**An open-source, self-hostable intelligent automation platform** — connect applications, APIs, and AI models through a visual drag-and-drop workflow builder, or describe what you want in plain language and let AI build the workflow for you.

[![Live App](https://img.shields.io/badge/Live_App-Visit_FlowForge_AI-000000?style=for-the-badge&logo=vercel&logoColor=white)](https://flowforge-ai-fawn.vercel.app)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg?style=for-the-badge)](LICENSE)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.8-3178C6?style=for-the-badge&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Next.js](https://img.shields.io/badge/Next.js-15-000000?style=for-the-badge&logo=next.js&logoColor=white)](https://nextjs.org/)

**[Live App](https://flowforge-ai-fawn.vercel.app)** · [Documentation](docs/ARCHITECTURE.md) · [Deployment Guide](docs/DEPLOYMENT.md) · [Contributing](CONTRIBUTING.md)

![FlowForge AI — Live View](docs/screenshots/landing.png)

</div>

---

## Key Features

- **Visual DAG Workflow Builder** — React Flow canvas (`@xyflow/react`) with undo/redo, copy/paste, auto-save, optimistic concurrency, and immutable workflow versions
- **Original Graph Execution Engine** — topological sorting, cycle detection, conditional branching, timeouts, retries with exponential backoff, and BullMQ/Redis job queues
- **34 Registered Nodes & Integrations** — core triggers/logic/data (`data_generator`, `assert_data`, HTTP, transform, filter) plus Google Sheets, Gmail, GitHub, Telegram, and Generic REST API
- **Schema-Validated AI Workflow Generator** — describe automations in English, Hindi, or Bengali; validated against real node input/output schemas
- **Workflow Simulator & AI Workflow Doctor** — dry-run workflows safely, inspect field mappings, and apply safe repairs with undo snapshots
- **Security-First Design** — AES-256-GCM encrypted credentials, SSRF protection, secret redaction, HMAC/Bearer webhooks, and workspace RBAC isolation

## Local Development (Optimized for 8 GB RAM)

### Prerequisites
- Node.js >= 20
- npm >= 10
- PostgreSQL 16 (via `brew install postgresql@16` or `docker compose up -d`)
- Redis 7 (via `brew install redis` or `docker compose up -d`)

### Setup
```bash
cp .env.example .env
# Fill ENCRYPTION_KEY (64 hex chars) and AUTH_SECRET (>= 32 chars) in .env
# Generate each with: openssl rand -hex 32
npm install
npm run db:migrate
npm run db:seed
npm run build
npm run dev
```

- Frontend: `http://localhost:3002` (or configured `APP_URL` / `PORT`)
- Backend API: `http://localhost:4000` (Liveness: `GET /health`, Readiness: `GET /health/ready`)

## Deployment

### Split Cloud Architecture (Vercel Web + Render API)

- **Web App (Vercel):** Import this repo in Vercel with **Root Directory** set to `apps/web` and env vars from `.env.example` (`AUTH_SECRET`, `ENCRYPTION_KEY`, `DATABASE_URL`, and `API_URL` pointing to your Render API).
- **Backend API + Worker (Render):** Configured via [`render.yaml`](render.yaml) and [`deploy/Dockerfile.api`](deploy/Dockerfile.api). Startup runs [`scripts/start-api.sh`](scripts/start-api.sh), which enforces fail-fast Prisma schema migrations before booting Node:

```sh
./scripts/start-api.sh
```

If configuring a **manual Render Node Web Service** instead of the Docker Blueprint, set the exact Render **Start Command** to:

```sh
npx prisma migrate deploy --schema=packages/database/prisma/schema.prisma && node apps/api/dist/index.js
```

Both commands fail loudly (non-zero exit) if `prisma migrate deploy` fails so the API never starts with an unmigrated database schema.

### Full Stack Self-Hosting (Docker Compose + Caddy TLS)

See [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) and [docs/GOOGLE_OAUTH_PRODUCTION.md](docs/GOOGLE_OAUTH_PRODUCTION.md) for Docker Compose production setup, automatic TLS, Google OAuth verification, and PostgreSQL backup/restore (`scripts/backup-db.sh`, `scripts/restore-db.sh`).

```bash
cp .env.production.example .env.production
# Fill DATABASE_URL, AUTH_SECRET, ENCRYPTION_KEY, domain, and OAuth client IDs/secrets
docker compose -f docker-compose.prod.yml up -d --build
```

## Documentation

- [System Architecture](docs/ARCHITECTURE.md) · [Execution Engine](docs/EXECUTION_ENGINE.md) · [Queue Architecture](docs/QUEUE_ARCHITECTURE.md)
- [Visual Workflow Editor](docs/EDITOR.md) · [Expression Syntax](docs/EXPRESSION_SYNTAX.md) · [Portable Workflow Format](docs/WORKFLOW_FORMAT.md)
- [AI Workflow Generator](docs/AI_WORKFLOW_GENERATOR.md) · [Workflow Doctor](docs/WORKFLOW_DOCTOR.md) · [Workflow Simulator](docs/SIMULATION.md)
- [External Integrations Guide](docs/INTEGRATIONS.md) · [OAuth 2.0 Setup Guide](docs/OAUTH_SETUP.md) · [API Reference](docs/API.md)
- [Security](docs/SECURITY.md) & [Security Policy](SECURITY.md) · [Node Development Guide](docs/NODE_DEVELOPMENT.md)
- [Production Deployment Guide](docs/DEPLOYMENT.md) · [Production Readiness Audit](docs/PRODUCTION_READINESS_AUDIT.md) · [Final Project Audit](docs/FINAL_PROJECT_AUDIT.md)
- [Contributing Guidelines](CONTRIBUTING.md) · [Development Progress](PROGRESS.md) · [Changelog](CHANGELOG.md)

## License

MIT License — see [LICENSE](LICENSE).
