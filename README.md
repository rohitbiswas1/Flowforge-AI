# FlowForge AI

**Automate Anything. Code Nothing.**

FlowForge AI is an open-source, self-hostable intelligent automation platform. Connect applications, APIs, and AI models through a visual DAG workflow builder or natural-language instructions.

## Key Features (Roadmap)

- **Visual DAG Workflow Builder** powered by React Flow (`@xyflow/react`)
- **Original Graph Execution Engine** with topological sorting, cycle detection, conditional branching, timeouts, retries with exponential backoff, and BullMQ/Redis job queues
- **Schema-Validated AI Workflow Generator** supporting English, Hindi, and Bengali
- **Workflow Simulator & AI Workflow Doctor** for dry-run testing and human-approved failure repairs
- **Security-First Design** with AES-256-GCM credential encryption, SSRF protection, secret redaction, and workspace isolation

## Architecture & Documentation

- [System Architecture](docs/ARCHITECTURE.md)
- [Execution Engine](docs/EXECUTION_ENGINE.md)
- [Expression Syntax](docs/EXPRESSION_SYNTAX.md)
- [Queue Architecture](docs/QUEUE_ARCHITECTURE.md)
- [Security](docs/SECURITY.md)
- [External Integrations Guide](docs/INTEGRATIONS.md)
- [OAuth 2.0 Setup Guide](docs/OAUTH_SETUP.md)
- [AI Workflow Generator](docs/AI_WORKFLOW_GENERATOR.md)
- [API Reference](docs/API.md)
- [Visual Workflow Editor](docs/EDITOR.md)
- [Node Development Guide](docs/NODE_DEVELOPMENT.md)
- [Portable Workflow Format](docs/WORKFLOW_FORMAT.md)
- [Platform Research & Competitive Analysis](docs/RESEARCH.md)
- [Phase 1 Summary](docs/PHASE_1_SUMMARY.md)
- [Phase 2 Summary](docs/PHASE_2_SUMMARY.md)
- [Phase 3 Summary](docs/PHASE_3_SUMMARY.md)
- [Phase 4 Summary](docs/PHASE_4_SUMMARY.md)
- [Phase 5 Summary](docs/PHASE_5_SUMMARY.md)
- [Phase 6 Summary](docs/PHASE_6_SUMMARY.md)
- [Development Progress](PROGRESS.md)

## Local Development (Optimized for 8 GB RAM)

### Prerequisites
- Node.js >= 20
- npm >= 10
- PostgreSQL 16 (via `brew install postgresql@16` or `docker compose up -d`)

### Setup
```bash
cp .env.example .env
# Fill ENCRYPTION_KEY (64 hex chars) and AUTH_SECRET in .env
npm install
npm run db:migrate
npm run db:seed
npm run build
npm run dev
```

- Frontend: `http://localhost:3000`
- Backend API: `http://localhost:4000` (Health check: `GET /health`)

## License

MIT License — see [LICENSE](LICENSE).
