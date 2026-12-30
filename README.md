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

**An open-source, self-hostable intelligent automation platform** — connect applications, APIs, and AI models through a visual drag-and-drop workflow builder, or simply describe what you want in plain language and let AI build the workflow for you.

- **Visual DAG Workflow Builder** — React Flow canvas (`@xyflow/react`) with undo/redo, copy/paste, auto-save, optimistic concurrency, and immutable workflow versions
- **Original Graph Execution Engine** — topological sorting, cycle detection, conditional branching, timeouts, retries with exponential backoff, and BullMQ/Redis job queues
- **34 Registered Nodes & Integrations** — core triggers/logic/data (`data_generator`, `assert_data`, HTTP, transform, filter) plus Google Sheets, Gmail, GitHub, Telegram, and Generic REST API
- **Schema-Validated AI Workflow Generator** — describe automations in English, Hindi, or Bengali; validated against real node input/output schemas
- **Workflow Simulator & AI Workflow Doctor** — dry-run workflows safely, inspect field mappings, and apply safe repairs with undo snapshots
- **Security-First Design** — AES-256-GCM encrypted credentials, SSRF protection, secret redaction, HMAC/Bearer webhooks, and workspace RBAC isolation

</div>

---

## ✨ What is FlowForge AI?

FlowForge AI lets you automate repetitive work without writing code. Build workflows visually on a canvas — connect triggers, logic, data, and integrations as nodes in a graph — or type a sentence like *"Every morning, fetch new rows from my Google Sheet and send me a summary on Telegram"* and the AI generator drafts a schema-validated workflow you can inspect, edit, simulate, and run.

Under the hood it is a real execution platform, not a demo: an original DAG (directed acyclic graph) engine runs your workflows with retries, timeouts, conditional branching, and queued background jobs, while credentials stay encrypted and every run is observable.

> **Note on the live demo:** the Vercel deployment hosts the FlowForge AI web app. Full workflow execution (API server, PostgreSQL, Redis queue) runs in the self-hosted stack described below — see [Deployment](#-deployment).

## 🎯 Key Features

- **🎨 Visual DAG Workflow Builder** — React Flow canvas with undo/redo, copy/paste, auto-save, optimistic concurrency, and immutable workflow versions
- **⚙️ Original Graph Execution Engine** — topological sorting, cycle detection, conditional branching, timeouts, retries with exponential backoff, and BullMQ/Redis job queues
- **🧩 34 Registered Nodes & Integrations** — core triggers/logic/data nodes (HTTP, transform, filter, `data_generator`, `assert_data`) plus Google Sheets, Gmail, GitHub, Telegram, and a Generic REST API connector
- **🤖 AI Workflow Generator** — describe a workflow in **English, Hindi, or Bengali** (Gemini-powered); every generated workflow is validated against a strict schema before it touches the canvas
- **🩺 Workflow Simulator & AI Doctor** — dry-run workflows safely, get failure diagnostics, intelligent data-mapping help, and human-approved repair suggestions
- **🔐 Security-First Design** — AES-256-GCM credential encryption, SSRF protection, secret redaction in logs, HMAC/Bearer authentication, and workspace RBAC isolation
- **🏠 Self-Hostable** — Docker Compose + Caddy with automatic HTTPS; designed to run comfortably on an 8 GB RAM machine

## 📸 Screenshots

| Visual Workflow Editor | Dashboard |
| --- | --- |
| ![Workflow Editor](docs/screenshots/editor-dark.png) | ![Dashboard](docs/screenshots/dashboard.png) |

| AI Workflow Generator | Integrations Marketplace |
| --- | --- |
| ![AI Generator](docs/screenshots/ai-generator-modal.png) | ![Integrations](docs/screenshots/integrations-marketplace.png) |

| Execution Detail | Templates |
| --- | --- |
| ![Execution Detail](docs/screenshots/execution-detail.png) | ![Templates](docs/screenshots/templates.png) |

## 🏗️ Architecture

```mermaid
flowchart LR
    User["User Browser<br/>(Next.js + React Flow)"] -->|HTTPS / REST / SSE| API["Express API Server"]
    API -->|Auth.js / JWT| DB[("PostgreSQL<br/>(Prisma)")]
    API -->|Enqueue Jobs| Redis[("Redis + BullMQ")]
    Worker["BullMQ Worker"] -->|Dequeue & Execute| Engine["DAG Execution Engine"]
    Engine -->|Read/Write State| DB
    Engine -->|Live Events| Redis
    Redis -->|Pub/Sub| API
    API -->|SSE Stream| User
    API -->|Prompt + Strict Schema| Gemini["Gemini API"]
    Engine -->|SSRF-Guarded HTTP| External["External APIs & Integrations"]
```

```text
flowforge-ai/
├── apps/
│   ├── web/            # Next.js 15 frontend (App Router, Tailwind CSS, React Flow)
│   └── api/            # Express API, BullMQ workers, DAG engine, AI service
├── packages/
│   ├── shared/         # Shared TypeScript types, Zod schemas, node contracts
│   └── database/       # Prisma schema, migrations, seed scripts
├── docs/               # Architecture, API, integrations, deployment guides
├── docker-compose.yml          # Local PostgreSQL + Redis
└── docker-compose.prod.yml     # Full production stack
```

## 🛠️ Tech Stack

| Layer | Technology |
| --- | --- |
| Frontend | Next.js 15, React 19, TypeScript, Tailwind CSS, React Flow (`@xyflow/react`) |
| Backend | Node.js, Express, BullMQ |
| Database | PostgreSQL 16 + Prisma ORM |
| Queue / Cache | Redis 7 |
| AI | Google Gemini (configurable model) |
| Auth | Auth.js (NextAuth v5), OAuth 2.0 (Google, GitHub) |
| Validation | Zod schemas shared across web, API, and AI outputs |
| Deployment | Vercel (web app), Docker Compose + Caddy (full self-hosted stack) |

## 🚀 Quick Start (Local Development)

### Prerequisites

- Node.js ≥ 20 and npm ≥ 10
- PostgreSQL 16 and Redis 7 — or just use Docker: `docker compose up -d`

### Setup

```bash
git clone https://github.com/rohitbiswas1/Flowforge-AI.git
cd Flowforge-AI

cp .env.example .env
# Fill ENCRYPTION_KEY (64 hex chars) and AUTH_SECRET (>= 32 chars) in .env
# Generate each with: openssl rand -hex 32
npm install
npm run db:migrate
npm run db:seed
npm run build
npm run dev
```

- **Frontend:** http://localhost:3002 (or your configured `APP_URL` / `PORT`)
- **Backend API:** http://localhost:4000 — liveness `GET /health`, readiness `GET /health/ready`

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

---

<div align="center">

**Built by [Rohit Biswas](https://github.com/rohitbiswas1)** · ⭐ Star this repo if FlowForge AI helps you automate something!

</div>
