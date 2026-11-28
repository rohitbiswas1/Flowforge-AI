# FlowForge AI — Portable Workflow Format (`1.0`)

FlowForge AI exports and imports workflows in a strict, versioned JSON format (`.flowforge.json`) validated by `PortableWorkflowSchema` in `packages/shared/src/portable.ts`.

## 1. Schema Structure

```json
{
  "formatVersion": "1.0",
  "name": "Daily Internship Finder",
  "description": "Retrieve and filter paid internship listings daily.",
  "privacyMode": false,
  "nodes": [
    {
      "id": "t1",
      "type": "schedule_trigger",
      "category": "trigger",
      "label": "Daily 08:00 Trigger",
      "position": { "x": 80, "y": 120 },
      "config": { "cron": "0 8 * * *", "timezone": "UTC" }
    }
  ],
  "edges": [
    {
      "id": "e1",
      "source": "t1",
      "target": "a1",
      "sourceHandle": "out",
      "targetHandle": "in"
    }
  ],
  "viewport": { "x": 0, "y": 0, "zoom": 1 }
}
```

## 2. Security & Safety Limits

- **No Secrets Exported:** `credentialId` references, API keys, passwords, OAuth tokens, and workspace IDs are stripped on export.
- **Size & Graph Bounds:** Maximum `1 MB` payload, `500` nodes, and `1000` edges.
- **Prototype Pollution Defense:** `sanitizeJsonValue` recursively strips `__proto__`, `constructor`, and `prototype` keys before Zod validation.
- **Structural Validation:** Imported graphs are checked by `validateWorkflowGraph` before replacing an existing draft.
