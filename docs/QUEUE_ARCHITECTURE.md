# FlowForge AI — Redis & BullMQ Queue Architecture

**Location:** `apps/api/src/queue/`

---

## 1. Queue & Worker Modes

- **Local Development (8 GB RAM):** `RUN_WORKER_IN_PROCESS=true` runs the BullMQ worker inside `apps/api` with `WORKER_CONCURRENCY=2` (singleton guard prevents duplicate workers).
- **Production:** Run `npm run start:worker --workspace=@flowforge/api` (`apps/api/src/worker.ts`) as a dedicated worker process.
- **Retention Bounds:** BullMQ retains at most `200` completed jobs (`1h`) and `500` failed jobs (`24h`). PostgreSQL `Execution` and `NodeExecution` tables are the authoritative history store.

## 2. Outbox Reconciliation & Recovery

1. `POST /run` persists `Execution` (`QUEUED`) in PostgreSQL first, then enqueues the BullMQ job (`jobId: executionId`) and stamps `outboxEnqueuedAt`.
2. If Redis is temporarily unavailable at enqueue time, the API falls back to asynchronous in-process execution or leaves `outboxEnqueuedAt: null` for recovery.
3. On worker startup and every `60s`, `reconcileExecutions()` re-enqueues `QUEUED` executions missing `outboxEnqueuedAt` and marks orphaned `RUNNING` executions (>10m old) as `FAILED` so executions never remain stuck `RUNNING` after a crash.

## 3. Cross-Worker SSE Event Bus

- `executionEventBus` (`apps/api/src/queue/events.ts`) publishes execution & node events over Redis Pub/Sub (`flowforge:exec-events:<executionId>`) with a 100-event ring buffer per execution for `Last-Event-ID` replay and 15s SSE heartbeats.
