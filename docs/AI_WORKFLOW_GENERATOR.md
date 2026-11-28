# FlowForge AI — AI Workflow Generator Architecture

**Locations:** `packages/shared/src/ai.ts`, `apps/api/src/ai/`, `apps/api/src/routes/ai.ts`, `apps/web/src/components/ai/ai-workflow-modal.tsx`

---

## 1. Gemini AI Infrastructure
- Uses `@google/genai` (`GoogleGenAI`) exclusively on the backend (`apps/api/src/ai/gemini-client.ts`).
- Configurable via `GEMINI_API_KEY`, `GEMINI_DEFAULT_MODEL` (default `gemini-2.5-flash`), `AI_REQUEST_TIMEOUT_MS` (`25000`), and `AI_MAX_OUTPUT_TOKENS` (`4096`). Workspaces can also store and select their own encrypted `gemini` credentials without exposing secret values.
- Verifies model availability (`ai.models.get({ model })` with 10-minute TTL cache) before generation and gracefully classifies invalid keys (`401`), quota exhaustion (`429`), unavailable models (`400`), and timeouts (`504`).

## 2. Schema Validation, Repair & Auto-Layout
- System instructions are dynamically built from `NODE_DEFINITIONS` (`NODE_REGISTRY` single source of truth).
- Every model response is sanitized (`sanitizeJsonValue`), parsed with `AiModelOutputSchema` + `WorkflowGraphSchema`, checked with `validateWorkflowGraph`, and SSRF-checked on any generated `http_request` URLs (`assertSafeOutboundUrl`).
- If validation fails, a bounded repair loop (max 2 attempts) feeds exact schema/graph errors back to Gemini.
- `layoutWorkflowDag` (`O(V + E)`) positions nodes cleanly by topological depth.

## 3. Multilingual & Conversational Editing
- Supports **English (`en`)**, **Hindi (`hi`)**, and **Bengali (`bn`)** with automatic Unicode script detection (`detectPromptLanguage`).
- Conversational editing (`POST /api/v1/workspaces/:workspaceId/ai/edit`) returns a proposed graph revision + structured diff (`addedNodes`, `removedNodes`, `modifiedNodes`) for review before applying to the canvas.

## 4. Safety Guarantees
- Prompts and model outputs are treated as untrusted data.
- Generated workflows **always** remain `DRAFT` until explicitly reviewed, configured, and executed by the user.
- All AI calls are rate-limited (`20 req/min`) and recorded in `AuditLog` with secret redaction.
