# FlowForge AI — REST API Reference

**Base URL:** `http://localhost:4000` (Direct) or `/api/backend` (Next.js BFF Proxy)
**Format:** JSON (`application/json`)

---

## 1. Health & Info (Public)
- `GET /health` — Service health, version, timestamp, uptime.
- `GET /api/v1/info` — Platform name, tagline, version, environment.

## 2. Error Response Format
```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Human-readable error message",
    "details": []
  }
}
```

## 3. Authentication & Profile
- `POST /api/v1/auth/register` — Register user (rate-limited), auto-creates personal workspace.
- `POST /api/v1/auth/login` — Verify credentials (rate-limited), returns user + HS256 JWT.
- `GET /api/v1/auth/me` — Authenticated user profile, preferences, and workspaces.
- `PATCH /api/v1/auth/me` — Update display name, timezone, and UI preferences.

## 4. Workspaces & Membership
All routes require `Authorization: Bearer <token>`.
- `GET /api/v1/workspaces` — List workspaces for the authenticated user.
- `POST /api/v1/workspaces` — Create a new workspace (caller becomes `OWNER`).
- `PATCH /api/v1/workspaces/:workspaceId` — Rename or update settings (`ADMIN+`).
- `DELETE /api/v1/workspaces/:workspaceId` — Delete non-personal workspace (`OWNER`).
- `GET /api/v1/workspaces/:workspaceId/members` — List workspace members (`VIEWER+`).
- `POST /api/v1/workspaces/:workspaceId/members` — Add member by email (`ADMIN+`).
- `PATCH /api/v1/workspaces/:workspaceId/members/:memberId` — Update member role (`ADMIN+`).
- `DELETE /api/v1/workspaces/:workspaceId/members/:memberId` — Remove member (`ADMIN+`).

## 5. Workflows & Versions
- `GET /api/v1/workspaces/:workspaceId/workflows` — Paginated list with `search`, `status`, `sortBy`, `sortOrder`, `page`, `limit` (`VIEWER+`).
- `POST /api/v1/workspaces/:workspaceId/workflows` — Create draft workflow + v1 snapshot (`EDITOR+`).
- `GET /api/v1/workspaces/:workspaceId/workflows/:workflowId` — Get workflow + recent versions (`VIEWER+`).
- `PATCH /api/v1/workspaces/:workspaceId/workflows/:workflowId` — Update name, description, status, privacyMode (`EDITOR+`).
- `POST /api/v1/workspaces/:workspaceId/workflows/:workflowId/duplicate` — Duplicate workflow as new draft (`EDITOR+`).
- `DELETE /api/v1/workspaces/:workspaceId/workflows/:workflowId` — Delete workflow (`ADMIN+`).
- `GET /api/v1/workspaces/:workspaceId/workflows/:workflowId/versions` — List immutable version snapshots (`VIEWER+`).
- `PUT /api/v1/workspaces/:workspaceId/workflows/:workflowId/draft` — Save mutable draft (`draftGraphJson`, `viewportJson`) with optimistic concurrency (`revision` check -> `409 REVISION_CONFLICT`), structural graph validation, and workspace credential ownership verification (`EDITOR+`).
- `POST /api/v1/workspaces/:workspaceId/workflows/:workflowId/versions` — Create immutable `WorkflowVersion` snapshot + normalized `WorkflowNode`/`WorkflowConnection` rows in a transaction and record audit log (`EDITOR+`).
- `POST /api/v1/workspaces/:workspaceId/workflows/:workflowId/versions/:versionId/restore` — Restore a historical version snapshot as the active mutable draft without mutating historical snapshots (`EDITOR+`).

## 6. Templates, Credentials, Integrations, Executions & Dashboard
- `GET /api/v1/templates` — List templates (filter by `category`, `search`).
- `POST /api/v1/templates/workspaces/:workspaceId/use/:templateId` — Create draft workflow from template (`EDITOR+`).
- `GET /api/v1/workspaces/:workspaceId/credentials` — List credential metadata + `maskedPreview` (`VIEWER+`). Never returns plaintext or ciphertext.
- `POST /api/v1/workspaces/:workspaceId/credentials` — Encrypt (AES-256-GCM) and store credential (`EDITOR+`).
- `DELETE /api/v1/workspaces/:workspaceId/credentials/:credentialId` — Delete credential (`ADMIN+`).
- `GET /api/v1/workspaces/:workspaceId/integrations` — List 12 catalog integrations with workspace status (`VIEWER+`).
- `GET /api/v1/workspaces/:workspaceId/executions` — Paginated execution history (`VIEWER+`).
- `POST /api/v1/workspaces/:workspaceId/executions/workflows/:workflowId/run` — Validate, snapshot immutable version if needed, create `Execution` (`QUEUED`), and enqueue BullMQ job (`EDITOR+`). Supports `idempotencyKey`.
- `GET /api/v1/workspaces/:workspaceId/executions/:executionId` — Execution details + `nodeExecutions` (`VIEWER+`).
- `POST /api/v1/workspaces/:workspaceId/executions/:executionId/cancel` — Cancel `QUEUED` or `RUNNING` execution (`EDITOR+`).
- `POST /api/v1/workspaces/:workspaceId/executions/:executionId/retry` — Retry execution as a new `Execution` (`EDITOR+`).
- `GET /api/v1/workspaces/:workspaceId/executions/:executionId/stream` — Authenticated SSE stream with `Last-Event-ID` replay & 15s heartbeats (`VIEWER+`).
- `GET /api/v1/workspaces/:workspaceId/executions/queue/health` — Redis & BullMQ queue health (`VIEWER+`).
- `POST /api/v1/workspaces/:workspaceId/workflows/:workflowId/activate` — Activate workflow, sync BullMQ schedules, and enable webhook endpoint (`EDITOR+`).
- `POST /api/v1/workspaces/:workspaceId/workflows/:workflowId/deactivate` — Deactivate workflow, disable schedules and webhook endpoint (`EDITOR+`).
- `GET /api/v1/workspaces/:workspaceId/workflows/:workflowId/webhook` — Webhook endpoint metadata (`VIEWER+`).
- `POST /api/v1/workspaces/:workspaceId/workflows/:workflowId/webhook/rotate-secret` — Rotate webhook secret, returning plaintext once (`ADMIN+`).
- `ALL /api/v1/webhooks/:pathToken` — Public authenticated webhook receiver (Bearer token or HMAC-SHA256 + 5m replay window).

## 7. AI Workflow Generation & Conversational Editing
- `GET /api/v1/workspaces/:workspaceId/ai/status` — Check Gemini configuration, default/suggested models, and workspace Gemini credentials metadata (`VIEWER+`).
- `POST /api/v1/workspaces/:workspaceId/ai/generate` — Generate a validated workflow proposal from English, Hindi, or Bengali prompts (`EDITOR+`, rate-limited 20 req/min).
- `POST /api/v1/workspaces/:workspaceId/ai/edit` — Generate a validated conversational edit proposal and diff against `currentGraph` (`EDITOR+`).
- `POST /api/v1/workspaces/:workspaceId/ai/approve-draft` — Persist an approved AI proposal as a `DRAFT` workflow without activating or executing it (`EDITOR+`).
- `GET /api/v1/workspaces/:workspaceId/dashboard` — Real database counts, recent workflows/executions, quick templates, and checklist (`VIEWER+`).
