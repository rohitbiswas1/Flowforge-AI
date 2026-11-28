# FlowForge AI — Custom DAG Execution Engine

**Location:** `apps/api/src/engine/dag-runner.ts`

---

## 1. Execution State Machine

### Workflow States
`QUEUED` → `RUNNING` → `SUCCESS` | `FAILED` | `CANCELLED` | `TIMED_OUT`

Terminal states (`SUCCESS`, `FAILED`, `CANCELLED`, `TIMED_OUT`) cannot transition further (`assertValidWorkflowTransition`).

### Node States
`PENDING` → `RUNNING` | `RETRYING` | `SKIPPED` → `SUCCESS` | `FAILED` | `CANCELLED` | `TIMED_OUT`

---

## 2. Branching & Merge Semantics

- Every outgoing edge carries an implicit (`out`) or explicit (`true` / `false`) `sourceHandle`.
- When a node completes with `SUCCESS`, only edges whose `sourceHandle` is in `result.activeOutputPorts` become **active** (carrying `result.output`). All other outgoing edges become **inactive**.
- When all incoming edges of a node are resolved:
  - If **zero** incoming edges are active (for a node with `> 0` incoming edges), the node is marked `SKIPPED` and its outgoing edges are immediately marked **inactive**, unblocking downstream merge nodes.
  - If **one** incoming edge is active, its payload is passed directly as `input`.
  - If **multiple** incoming edges are active (fan-in merge), inputs are aggregated deterministically into `{ [sourceNodeId]: payload }`.
- Ready nodes execute in parallel up to `maxNodeConcurrency` (default `4`).

---

## 3. Retries, Idempotency & Cancellation

- Transient failures (`RetryableNodeError` such as HTTP `429`/`5xx` or network errors) retry with exponential backoff + jitter up to `maxRetryAttempts` (`5`). Permanent configuration/validation/4xx/SSRF errors (`PermanentNodeError`) fail immediately without retrying.
- Arbitrary external API calls cannot guarantee exactly-once delivery; `POST /run` supports `idempotencyKey` (`unique(workspaceId, idempotencyKey)`) and BullMQ deduplicates internal jobs by `jobId: executionId`.
- Cancellation uses `AbortController` + Redis Pub/Sub (`flowforge:cancel`) to abort running/delayed nodes immediately. Cancellation cannot undo external HTTP side effects that already completed before the abort signal arrived.
