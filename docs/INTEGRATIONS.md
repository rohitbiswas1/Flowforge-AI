# FlowForge AI — External Integrations Guide

FlowForge AI Phase 6 introduces a modular, extensible third-party integration framework built on top of `NODE_REGISTRY`, AES-256-GCM encrypted workspace credentials, and the custom DAG execution engine.

---

## 1. Implemented Integrations & Registered Nodes (32 Total Nodes)

| Integration | Auth Method(s) | Registered Nodes |
| :--- | :--- | :--- |
| **Core Workflow Nodes** | None / Gemini | `manual_trigger`, `schedule_trigger`, `webhook_trigger`, `data_transform`, `json_parser`, `ai_text_processor`, `if_else`, `filter`, `delay`, `console_output`, `save_result` (11) |
| **Generic REST API (`http_api`)** | None, Bearer Token, API Key Header, Basic Auth | `http_request` (1, enhanced with credential auth & bounded pagination) |
| **GitHub (`github`)** | Fine-Grained PAT, OAuth 2.0 | `github_list_repositories`, `github_get_repository`, `github_list_issues`, `github_create_issue`, `github_list_pull_requests`, `github_get_pull_request`, `github_list_commits` (7) |
| **Google Sheets (`google_sheets`)** | Google OAuth 2.0 + PKCE | `google_sheets_get_rows`, `google_sheets_append_rows`, `google_sheets_update_rows`, `google_sheets_find_rows`, `google_sheets_create_spreadsheet` (5) |
| **Gmail (`gmail`)** | Google OAuth 2.0 + PKCE | `gmail_search_messages`, `gmail_get_message`, `gmail_create_draft`, `gmail_send_message`, `gmail_add_label` (5) |
| **Telegram (`telegram`)** | Bot Token | `telegram_send_message`, `telegram_send_photo`, `telegram_get_chat` (3) |

---

## 2. Connecting Telegram Bot

1. Message `@BotFather` on Telegram and run `/newbot` to create a bot and obtain your Bot Token.
2. Add the bot to your target group or channel (or start a direct chat with it) to obtain the numeric `chatId`.
3. Open **Credentials → Add credential → Telegram**, paste the bot token, and click **Verify** (calls `getMe`).
4. Bot tokens are encrypted with AES-256-GCM and scrubbed from all URLs, errors, and execution logs.

---

## 3. Connecting GitHub

1. In GitHub → **Settings → Developer settings → Personal access tokens → Fine-grained tokens**, create a token scoped to only the repositories and minimum permissions you need (e.g. Metadata, Issues, Pull Requests).
2. Store it in **Credentials → GitHub** and click **Verify** (calls `GET https://api.github.com/user` and records granted scopes).
3. Alternatively, configure `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET` in `.env` to enable GitHub OAuth 2.0.

---

## 4. Safety & Reliability Guardrails

- **No Blind Write Retries:** Non-idempotent write operations (`gmail_send_message`, `google_sheets_append_rows`, `github_create_issue`, `telegram_send_message`) never blindly retry on ambiguous upstream errors.
- **Explicit Outbound Email Approval:** `gmail_send_message` requires `approved: true` on the node configuration; AI-generated workflows default to `gmail_create_draft` or `approved: false`.
- **Formula Injection Protection:** `google_sheets_append_rows` and `google_sheets_update_rows` escape leading `=`, `+`, `-`, `@`, `\t`, and `\r` characters by default.
- **SSRF & Redirect Validation:** All outbound HTTP calls validate resolved DNS IPs against private/reserved ranges and re-validate every manual redirect hop.
