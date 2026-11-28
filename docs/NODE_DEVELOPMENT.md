# FlowForge AI — Node Development Guide

FlowForge AI uses a typed node registry in `packages/shared/src/nodes.ts` as the single source of truth for node rendering, dynamic inspector form generation, and graph validation.

## 1. Node Definition Contract

Every node implements `NodeDefinition`:
- `type`: Unique snake_case identifier (e.g., `http_request`)
- `name`: Human-readable display name
- `description`: Short explanation shown in the Node Library and Inspector
- `category`: `'trigger' | 'action' | 'logic' | 'output'`
- `icon`: Lucide icon identifier
- `inputs` / `outputs`: Port definitions (`{ id, label, dataType }`)
- `configSchema`: Strict Zod schema validating node configuration
- `defaultConfig`: Default configuration matching `configSchema`
- `fields`: Declarative inspector form fields (`text`, `textarea`, `number`, `select`, `boolean`, `json`)
- `executionAvailable`: `boolean` (`false` until Phase 4 runtime handler is registered)
- `schemaVersion`: Integer schema version (currently `1`)
- `credentialProvider`: Optional provider slug (e.g., `gemini`, `http_api`)

## 2. Adding a New Node

1. Define a Zod config schema in `packages/shared/src/nodes.ts`.
2. Add the `NodeDefinition` entry to `NODE_DEFINITIONS`.
3. Add unit tests in `packages/shared/src/phase3.test.ts` verifying `validateNodeConfig(type, def.defaultConfig)`.
4. Register the corresponding runtime executor in `apps/api/src/engine/executors.ts` (`EXECUTOR_REGISTRY`) and set `executionAvailable: true` in `NODE_DEFINITIONS`.

## 3. Initial 12 Core Nodes

| Category | Type | Name |
| :--- | :--- | :--- |
| Trigger | `manual_trigger` | Manual Trigger |
| Trigger | `schedule_trigger` | Schedule Trigger |
| Trigger | `webhook_trigger` | Webhook Trigger |
| Action | `http_request` | HTTP Request |
| Action | `data_transform` | Data Transform |
| Action | `json_parser` | JSON Parser |
| Action | `ai_text_processor` | AI Text Processor |
| Logic | `if_else` | If / Else |
| Logic | `filter` | Filter |
| Logic | `delay` | Delay |
| Output | `console_output` | Console Output |
| Output | `save_result` | Save Result |
