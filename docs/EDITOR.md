# FlowForge AI — Visual Workflow Editor

**Route:** `/workflows/[id]/editor`
**Engine:** `@xyflow/react` (React Flow), lazy-loaded via `next/dynamic` (`ssr: false`).

---

## 1. Layout

- **Top Toolbar:** Back to workflows, editable workflow name, status badge, auto-save state (`Saved`, `Unsaved changes`, `Saving...`, `Save failed`, `Revision conflict`), Undo/Redo, Validate, Import/Export JSON, Save Version, Version History, Editor Settings, and Run (disabled until Phase 4).
- **Left Panel (Node Library):** Searchable, collapsible library grouped by Triggers (amber), Actions (blue), Logic (violet), Outputs (emerald), and Recently Used nodes. Supports drag-and-drop and click-to-add.
- **Center Canvas:** Infinite pannable canvas, dot-grid background, zoom controls, mini-map, box/multi-selection, connection validation (`isValidConnection`), and right-click context menu.
- **Right Panel (Node Inspector):** Dynamic Zod-validated configuration forms, schedule cron preview, workspace credential reference selector, port list, Duplicate, and Delete.
- **Bottom Panel:** Collapsible drawer showing validation issues, graph statistics (`nodeCount`, `edgeCount`, `maxDepth`), revision number, and reserved Execution Logs tab.

## 2. Keyboard Shortcuts

All shortcuts are automatically bypassed while typing inside inputs, textareas, or selects.

| Shortcut | Action |
| :--- | :--- |
| `Cmd/Ctrl + Z` | Undo |
| `Cmd/Ctrl + Shift + Z` | Redo |
| `Cmd/Ctrl + C` | Copy selected nodes (and internal edges) |
| `Cmd/Ctrl + V` | Paste copied nodes with fresh IDs |
| `Cmd/Ctrl + D` | Duplicate selected nodes |
| `Cmd/Ctrl + A` | Select all nodes |
| `Cmd/Ctrl + S` | Save draft immediately |
| `Delete` / `Backspace` | Delete selected nodes/edges |
| `Escape` | Clear selection & close context menu |
| `F` | Fit canvas to view |

## 3. Auto-Save & Optimistic Concurrency

- Edits to the canvas or workflow metadata trigger a **1.5s debounced** `PUT /api/v1/workspaces/:workspaceId/workflows/:workflowId/draft` request.
- Transient failures retry up to 2 times with bounded backoff while preserving unsaved state.
- Each save increments `Workflow.revision`. Stale tabs receive `409 REVISION_CONFLICT` rather than silently overwriting newer edits.
- Mutable drafts are stored in `Workflow.draftGraphJson` and never pollute immutable `WorkflowVersion` history.
