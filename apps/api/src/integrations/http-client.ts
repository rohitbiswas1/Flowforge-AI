import { assertSafeOutboundUrl, SsrfBlockedError } from '../engine/ssrf.js';
import { redactSecrets } from '../engine/redact.js';

export class ProviderApiError extends Error {
  status: number;
  code: string;
  retryable: boolean;
  retryAfterMs?: number;

  constructor(
    message: string,
    options: { status: number; code: string; retryable?: boolean; retryAfterMs?: number },
  ) {
    super(message);
    this.name = 'ProviderApiError';
    this.status = options.status;
    this.code = options.code;
    this.retryable = Boolean(options.retryable);
    this.retryAfterMs = options.retryAfterMs;
  }
}

export interface SafeRequestOptions {
  method?: string;
  url: string;
  headers?: Record<string, string>;
  body?: string;
  timeoutMs?: number;
  maxRetries?: number;
  maxResponseBytes?: number;
  maxRedirects?: number;
  isWriteOperation?: boolean;
  signal?: AbortSignal;
  secretsToRedact?: string[];
  fetchFn?: typeof fetch;
  lookupFn?: (hostname: string) => Promise<Array<{ address: string }>>;
}

export interface SafeResponseResult {
  status: number;
  headers: Record<string, string>;
  text: string;
  json: unknown;
  url: string;
}

export function parseRetryAfterHeader(value: string | null): number | undefined {
  if (!value) return undefined;
  const seconds = Number(value);
  if (!Number.isNaN(seconds) && seconds >= 0) {
    return Math.min(seconds * 1000, 30000);
  }
  const dateMs = Date.parse(value);
  if (!Number.isNaN(dateMs)) {
    return Math.max(0, Math.min(dateMs - Date.now(), 30000));
  }
  return undefined;
}

async function readResponseTextWithLimit(res: Response, maxBytes: number): Promise<string> {
  if (!res.body) {
    return await res.text();
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new ProviderApiError(`Response exceeded maximum allowed size of ${maxBytes} bytes.`, {
          status: 413,
          code: 'RESPONSE_TOO_LARGE',
          retryable: false,
        });
      }
      chunks.push(value);
    }
  }

  return Buffer.concat(chunks).toString('utf8');
}

export async function safeExternalRequest(options: SafeRequestOptions): Promise<SafeResponseResult> {
  const method = (options.method ?? 'GET').toUpperCase();
  const timeoutMs = Math.min(Math.max(options.timeoutMs ?? 15000, 500), 60000);
  const maxResponseBytes = options.maxResponseBytes ?? 1024 * 1024;
  const maxRedirects = options.maxRedirects ?? 3;
  // Never blindly retry non-idempotent external write operations
  const maxRetries = options.isWriteOperation ? 0 : Math.min(Math.max(options.maxRetries ?? 2, 0), 4);
  const fetchFn = options.fetchFn ?? fetch;
  const secrets = options.secretsToRedact ?? [];

  let lastError: unknown;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    let currentUrl = options.url;
    const currentHeaders = { ...(options.headers ?? {}) };

    try {
      for (let hop = 0; hop <= maxRedirects; hop++) {
        const safeUrl = await assertSafeOutboundUrl(currentUrl, options.lookupFn);

        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(new Error('Request timed out')), timeoutMs);
        const onParentAbort = () => controller.abort(options.signal?.reason);
        options.signal?.addEventListener('abort', onParentAbort, { once: true });

        try {
          const res = await fetchFn(safeUrl.toString(), {
            method,
            headers: currentHeaders,
            body: method === 'GET' || method === 'HEAD' ? undefined : options.body,
            redirect: 'manual',
            signal: controller.signal,
          });

          if (res.status >= 300 && res.status < 400) {
            const location = res.headers.get('location');
            if (!location) {
              throw new ProviderApiError(`Redirect (${res.status}) missing Location header.`, {
                status: res.status,
                code: 'INVALID_REDIRECT',
                retryable: false,
              });
            }
            if (hop === maxRedirects) {
              throw new ProviderApiError(`Exceeded maximum redirects (${maxRedirects}).`, {
                status: 310,
                code: 'TOO_MANY_REDIRECTS',
                retryable: false,
              });
            }
            const nextUrl = new URL(location, safeUrl);
            if (nextUrl.origin !== safeUrl.origin) {
              delete currentHeaders.Authorization;
              delete currentHeaders.authorization;
              delete currentHeaders.Cookie;
              delete currentHeaders.cookie;
              delete currentHeaders['X-API-Key'];
              delete currentHeaders['x-api-key'];
            }
            currentUrl = nextUrl.toString();
            continue;
          }

          const text = await readResponseTextWithLimit(res, maxResponseBytes);
          let json: unknown = null;
          try {
            json = text ? JSON.parse(text) : null;
          } catch {
            json = null;
          }

          const headersObj: Record<string, string> = {};
          res.headers.forEach((v, k) => {
            if (!/^(set-cookie|authorization)$/i.test(k)) {
              headersObj[k] = v;
            }
          });

          if (res.status === 429 || res.status >= 500) {
            const retryAfterMs = parseRetryAfterHeader(res.headers.get('retry-after'));
            const msg = String(redactSecrets(`Upstream returned HTTP ${res.status}`, secrets));
            throw new ProviderApiError(msg, {
              status: res.status,
              code: res.status === 429 ? 'RATE_LIMITED' : 'UPSTREAM_ERROR',
              retryable: true,
              retryAfterMs,
            });
          }

          return {
            status: res.status,
            headers: headersObj,
            text,
            json,
            url: safeUrl.toString(),
          };
        } finally {
          clearTimeout(timeoutId);
          options.signal?.removeEventListener('abort', onParentAbort);
        }
      }
    } catch (err) {
      if (err instanceof SsrfBlockedError) {
        throw err;
      }
      lastError = err;
      const isAbort = (err as Error)?.name === 'AbortError' && options.signal?.aborted;
      if (isAbort) {
        throw new ProviderApiError('Request was cancelled.', {
          status: 499,
          code: 'CANCELLED',
          retryable: false,
        });
      }

      const retryable = err instanceof ProviderApiError ? err.retryable : !options.isWriteOperation;
      if (!retryable || attempt === maxRetries) {
        if (err instanceof ProviderApiError) throw err;
        const safeMsg = String(redactSecrets((err as Error)?.message ?? 'External request failed.', secrets));
        throw new ProviderApiError(safeMsg, {
          status: 502,
          code: 'NETWORK_ERROR',
          retryable: false,
        });
      }

      const baseDelay =
        err instanceof ProviderApiError && err.retryAfterMs !== undefined
          ? err.retryAfterMs
          : Math.min(400 * 2 ** attempt, 8000);
      const jitter = Math.floor(Math.random() * 150);
      await new Promise((r) => setTimeout(r, baseDelay + jitter));
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new ProviderApiError('External request failed.', { status: 502, code: 'NETWORK_ERROR' });
}
