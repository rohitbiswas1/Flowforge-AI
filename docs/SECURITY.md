# FlowForge AI — Security Architecture

---

## 1. Authentication & Workspace Isolation
- Auth.js v5 (`Credentials` + optional OAuth) with HTTP-only session cookies and Next.js BFF proxy minting 2-minute HS256 JWTs for Express.
- Every workspace API endpoint verifies `WorkspaceMember` role (`OWNER`, `ADMIN`, `EDITOR`, `VIEWER`). `VIEWER` users are strictly read-only.

## 2. Credential Vault & Secret Redaction
- Credentials are encrypted at rest with **AES-256-GCM** (`ENCRYPTION_KEY`) and decrypted only in-memory inside the worker or verification handler.
- `redactSecrets()` recursively scrubs `Authorization`, `Bearer ...`, `Basic ...`, `apiKey`, `token`, `password`, `secret`, bot tokens, and OAuth tokens before persisting `NodeExecution` inputs, outputs, errors, or logs.
- Credentials are never returned in plaintext via frontend APIs, AI prompts, or portable `.flowforge.json` exports.

## 3. OAuth 2.0 Security (`apps/api/src/integrations/oauth/google.ts`)
- **PKCE (`S256`)** code verifier + challenge stored server-side.
- **CSRF & Replay Protection:** `OAuthState` records bind `state` to `workspaceId`, `userId`, `provider`, 10-minute `expiresAt`, and atomic single-use `usedAt` consumption.
- **Concurrent Refresh Protection:** In-flight refreshes are deduplicated per `credentialId` to prevent refresh token races.
- **Revocation:** Disconnecting an OAuth credential calls `https://oauth2.googleapis.com/revoke` and updates health status to `REVOKED`.

## 4. SSRF Protection (`apps/api/src/engine/ssrf.ts` & `apps/api/src/integrations/http-client.ts`)
- Restricts outbound HTTP requests to `http:` / `https:` protocols.
- Blocks `localhost`, `.local`, `.internal`, and all private/loopback/link-local/CGNAT/multicast/cloud-metadata IPv4 & IPv6 ranges.
- Resolves DNS (`dns.lookup(..., { all: true })`) and validates every IP before connecting.
- Uses `redirect: 'manual'` and re-validates every redirect target (up to 3 hops) while stripping `Authorization`, `Cookie`, and `X-API-Key` headers on cross-origin redirects.
- Enforces 1 MB response-size limits and configurable timeouts.

## 5. External Write & AI Safety
- Non-idempotent external write operations (`gmail_send_message`, `google_sheets_append_rows`, `github_create_issue`, `telegram_send_message`) disable automatic retries.
- `gmail_send_message` requires `approved: true`; HTML bodies are sanitized to strip `<script>`, inline `on*` handlers, and `javascript:` URIs.
- `google_sheets_append_rows` and `google_sheets_update_rows` neutralize spreadsheet formula injection (`=`, `+`, `-`, `@`, `\t`, `\r`) by default.
- AI-generated workflows always remain `DRAFT` and treat external emails, API responses, and documents as untrusted data.

## 6. Authenticated Webhooks
- Unauthenticated webhook execution is disabled.
- Supports `Bearer` token (SHA-256 hashed at rest, `crypto.timingSafeEqual`) and `HMAC-SHA256` (`X-FlowForge-Signature` + `X-FlowForge-Timestamp` 5-minute replay protection).
