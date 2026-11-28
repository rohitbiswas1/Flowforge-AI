# FlowForge AI — Security Architecture

---

## 1. Authentication & Workspace Isolation
- Auth.js v5 (`Credentials` + optional OAuth) with HTTP-only session cookies and Next.js BFF proxy minting 2-minute HS256 JWTs for Express.
- Every workspace API endpoint verifies `WorkspaceMember` role (`OWNER`, `ADMIN`, `EDITOR`, `VIEWER`). `VIEWER` users are strictly read-only.

## 2. Credential Vault & Secret Redaction
- Credentials are encrypted at rest with **AES-256-GCM** (`ENCRYPTION_KEY`) and decrypted only in-memory inside the worker during node execution.
- `redactSecrets()` recursively scrubs `Authorization`, `Bearer ...`, `apiKey`, `token`, `password`, `secret`, and exact decrypted credential strings before persisting `NodeExecution` inputs, outputs, errors, or logs.

## 3. SSRF Protection (`apps/api/src/engine/ssrf.ts`)
- Restricts `http_request` to `http:` / `https:` protocols.
- Blocks `localhost`, `.local`, `.internal`, and all private/loopback/link-local/CGNAT/multicast/cloud-metadata IPv4 & IPv6 ranges (`127.0.0.0/8`, `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`, `169.254.0.0/16`, `::1`, `fc00::/7`, `fe80::/10`).
- Resolves DNS (`dns.lookup(..., { all: true })`) and validates every IP before connecting; disables auto-redirects (`redirect: 'manual'`).

## 4. Authenticated Webhooks
- Unauthenticated webhook execution is disabled.
- Supports `Bearer` token (SHA-256 hashed at rest, `crypto.timingSafeEqual`) and `HMAC-SHA256` (`X-FlowForge-Signature` + `X-FlowForge-Timestamp` 5-minute replay protection).
