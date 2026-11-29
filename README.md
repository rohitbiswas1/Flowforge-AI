# FlowForge AI

**Automate Anything. Code Nothing.**

FlowForge AI is an open-source, self-hostable intelligent automation platform. Connect applications, APIs, and AI models through a visual DAG workflow builder or natural-language instructions.

## Key Features

- **Visual DAG Workflow Builder** powered by React Flow (`@xyflow/react`) with undo/redo, copy/paste, auto-save, optimistic concurrency, and immutable versions
- **Original Graph Execution Engine** with topological sorting, cycle detection, conditional branching, timeouts, retries with exponential backoff, and BullMQ/Redis job queues
- **34 Registered Nodes & Integrations** across core triggers/logic/data (`data_generator`, `assert_data`, HTTP, transform, filter) and external connectors (Google Sheets, Gmail, GitHub, Telegram, Generic REST API)
- **Schema-Validated AI Workflow Generator** (Gemini) supporting English, Hindi, and Bengali
- **Workflow Simulator, Intelligent Data Mapping & AI Workflow Doctor** for dry-run testing, failure diagnostics, and human-approved repairs
- **Security-First Design** with AES-256-GCM credential encryption, SSRF protection, secret redaction, HMAC/Bearer webhooks, and workspace RBAC isolation

## Architecture & Documentation

- [System Architecture](docs/ARCHITECTURE.md)
- [Execution Engine](docs/EXECUTION_ENGINE.md)
- [Expression Syntax](docs/EXPRESSION_SYNTAX.md)
- [Queue Architecture](docs/QUEUE_ARCHITECTURE.md)
- [Security](docs/SECURITY.md) & [Security Policy](SECURITY.md)
- [External Integrations Guide](docs/INTEGRATIONS.md)
- [OAuth 2.0 Setup Guide](docs/OAUTH_SETUP.md)
- [AI Workflow Generator](docs/AI_WORKFLOW_GENERATOR.md)
- [Workflow Doctor](docs/WORKFLOW_DOCTOR.md) & [Workflow Simulator](docs/SIMULATION.md)
- [API Reference](docs/API.md)
- [Visual Workflow Editor](docs/EDITOR.md)
- [Node Development Guide](docs/NODE_DEVELOPMENT.md)
- [Portable Workflow Format](docs/WORKFLOW_FORMAT.md)
- [Production Deployment Guide](docs/DEPLOYMENT.md)
- [Production Readiness Audit](docs/PRODUCTION_READINESS_AUDIT.md)
- [Final Project Audit (Phase 8.1)](docs/FINAL_PROJECT_AUDIT.md)
- [Contributing Guidelines](CONTRIBUTING.md)
- [Development Progress](PROGRESS.md)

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
npm install
npm run db:migrate
npm run db:seed
npm run build
npm run dev
```

- Frontend: `http://localhost:3000`
- Backend API: `http://localhost:4000` (Liveness: `GET /health`, Readiness: `GET /health/ready`)

## Production Self-Hosting

See [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) for full Docker Compose + Caddy 2 automatic TLS deployment, environment validation, and automated PostgreSQL backup/restore instructions (`scripts/backup-db.sh`, `scripts/restore-db.sh`).

## License

MIT License — see [LICENSE](LICENSE).
