# Contributing to FlowForge AI

Thank you for contributing to **FlowForge AI**!

---

## Development Setup

1. Install Node.js `>= 20` and npm `>= 10`.
2. Start local PostgreSQL 16 and Redis 7 (`docker compose up -d`).
3. Copy `.env.example` to `.env` and fill in required local values.
4. Install dependencies and run migrations:
   ```bash
   npm ci
   npm run db:migrate
   ```
5. Run checks before opening a PR:
   ```bash
   npm run build
   npm run typecheck
   npm run lint
   npm test
   ```

## Guidelines
- Keep runtime memory lightweight so local development runs smoothly on 8 GB RAM machines.
- Never commit `.env`, API keys, OAuth client secrets, or production dumps.
- Add Vitest unit/integration tests (and Playwright specs for UI flows) for every new feature or bug fix.
- All new nodes must register a Zod config schema in `packages/shared` and an executor in `apps/api/src/engine`.
