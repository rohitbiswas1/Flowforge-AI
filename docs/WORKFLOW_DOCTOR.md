# FlowForge AI — Workflow Doctor & AI-Assisted Repair

The **Workflow Doctor** is FlowForge AI's static + runtime diagnostic engine (`apps/api/src/services/workflow-doctor.ts`, `packages/shared/src/doctor.ts`). It inspects workflow graphs, node configurations, attached credentials, revision conflict logs, and failed execution telemetry to surface actionable root causes and optional AI-generated repairs.

---

## 1. Diagnostic Capabilities

Workflow Doctor checks for:
- **Unsupported Node Types (`UNSUPPORTED_NODE_TYPE`)**: Detects node types missing from `NODE_REGISTRY`.
- **Invalid Node Configurations (`INVALID_NODE_CONFIG`, `INVALID_STATIC_JSON`)**: Validates every node against its Zod config schema and verifies JSON fields (`sampleInputJson`, `mappingsJson`, `defaultsJson`, `fieldsJson`).
- **Field Mapping & Expression Mismatches (`INCOMPATIBLE_FIELD_PATH`, `INCOMPATIBLE_PATH_SYNTAX`, `DATA_MAPPING_MISMATCH`, `INVALID_SHEETS_VALUES`, `JSON_PARSE_FAILURE`)**: Detects broken upstream/downstream field paths, `{{...}}` / `$` template syntax inside plain path fields (`arrayPath`, `uniqueField`, `dedupeKeyField`, `inputField`), and JSON parser failures.
- **AI Response Truncation (`AI_RESPONSE_TRUNCATED`)**: Detects `finishReason: MAX_TOKENS` or truncated model JSON payloads and recommends switching bulk generation to `data_generator`.
- **Credentials & Token Health (`MISSING_CREDENTIAL`, `CREDENTIAL_NOT_FOUND`, `EXPIRED_OR_INVALID_TOKEN`)**: Verifies required credentials exist and are not expired or marked invalid.
- **Google Sheets & Data Quality (`INVALID_SPREADSHEET_RANGE`, `SPREADSHEET_RANGE_OR_ID_ERROR`, `MISSING_DEDUPE_KEY`, `UNEXPECTED_RECORD_COUNT`, `ALL_RECORDS_SKIPPED_AS_DUPLICATES`)**: Validates A1 notation, `dedupeKeyField`, and `assert_data` record count/uniqueness violations.
- **Runtime, Rate Limits & Concurrency (`API_RATE_LIMIT_OR_NETWORK`, `PAYLOAD_LIMIT_VIOLATION`, `REVISION_CONFLICT_DETECTED`, `NODE_RUNTIME_FAILURE`)**: Surfaces `429`/network errors, payload size limits, and optimistic concurrency `409` conflicts.

Each finding includes `severity`, `category`, `affectedNodeId`, `rootCause`, redacted `evidence`, and `recommendedSolution`.

---

## 2. AI-Assisted Repair & Safety Boundaries

- **Redaction:** All secrets, tokens, and credentials are stripped/redacted (`redactSecrets`) before constructing the AI repair prompt. `credentialId` references are preserved locally and re-attached to the repaired graph.
- **Privacy Mode:** When `workflow.privacyMode` is enabled, `POST /api/v1/workspaces/:workspaceId/doctor/repair` returns `403 PRIVACY_MODE_AI_CONSENT_REQUIRED` unless `allowAiWithPrivacyConsent: true` is explicitly confirmed by the user.
- **Diff Preview & Manual Approval:** Proposed repairs are validated against `WorkflowGraphSchema` and `validateWorkflowGraph`, returned with a structural `diff` (`addedNodes`, `removedNodes`, `modifiedNodes`), and **never** auto-applied or auto-executed.

---

## 3. Multilingual Explainer & Cost Estimator

`POST /api/v1/workspaces/:workspaceId/doctor/explain` produces step-by-step workflow explanations in **English (`en`)**, **Hindi (`hi`)**, and **Bengali (`bn`)**, along with complexity ratings, estimated API request counts, estimated AI token usage, and clearly labeled cost estimates.
