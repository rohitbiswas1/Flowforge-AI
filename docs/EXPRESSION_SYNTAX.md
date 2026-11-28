# FlowForge AI — Safe Expression Syntax

**Location:** `apps/api/src/engine/expressions.ts`

---

## 1. Supported References

- `{{input.field}}` — Access fields on the incoming node payload
- `{{input.items[0].title}}` — Safe array indexing and nested object access
- `{{nodes.node_id.output}}` — Reference outputs from previously completed nodes
- `{{execution.id}}` — Current execution UUID
- `{{execution.startedAt}}` — ISO timestamp when execution started
- `{{execution.workflowId}}` — Workflow UUID
- `{{execution.triggerType}}` — Trigger type (`manual`, `schedule`, `webhook`, `retry`)

When an expression is the entire string (e.g. `"{{input.items}}"`), the original typed value (array/object/number) is preserved. When embedded inside text (e.g. `"Hello {{input.name}}"`), values are interpolated as strings.

## 2. Security Constraints

- **No `eval` or arbitrary JS:** Expressions are strictly property-path lookups.
- **Blocked Segments:** `__proto__`, `constructor`, `prototype`, `process`, `env`, `global`, `globalThis`, `require`, `module`, `eval`, `Function`.
- **Blocked Characters:** `(`, `)`, `;`, `=`, `` ` ``, `$`, `{`, `}` inside path segments.
- **Bounds:** Max expression length `400` characters, max nesting depth `10`.
