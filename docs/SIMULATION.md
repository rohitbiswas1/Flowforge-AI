# FlowForge AI — Workflow Simulator (Dry-Run Mode)

The **Workflow Simulator** (`apps/api/src/engine/simulator.ts`) lets users test workflows safely before running live executions against external APIs.

---

## 1. Safety Guarantees

- **Zero External Side Effects:** `http_request`, `ai_text_processor`, `github_*`, `google_sheets_*`, `gmail_*`, and `telegram_*` nodes are intercepted in simulation mode. No emails, Telegram messages, GitHub mutations, Google Sheets writes, or external HTTP requests are executed.
- **Deterministic Core Execution:** `manual_trigger`, `schedule_trigger`, `webhook_trigger`, `data_generator`, `data_transform`, `json_parser`, `if_else`, `filter`, `assert_data`, `console_output`, and `save_result` execute their real deterministic logic against `sampleInput` or generated datasets.
- **Clear Identification:** Simulation responses include `isSimulation: true`, per-node `sideEffectPrevented` labels, and `SIMULATION (NO SIDE EFFECTS)` badges in the editor and execution detail views. Persisted simulations are stored with `Execution.isSimulation = true` and excluded from live production analytics.

---

## 2. Endpoint & Editor Integration

- **API Endpoint:** `POST /api/v1/workspaces/:workspaceId/workflows/:workflowId/simulate`
  - Accepts optional `{ graph, sampleInput, mockOverrides, persistSimulation }`.
  - Returns `{ simulation: { isSimulation: true, status, expectedRecordCount, validationFailures, estimatedDurationMs, estimatedApiCalls, estimatedAiTokens, nodeResults, finalOutput }, executionId? }`.
- **Visual Editor:** Click **Simulate** in the workflow editor toolbar to run a dry-run on the current draft and inspect node-by-node inputs, outputs, record counts, and prevented side effects.
