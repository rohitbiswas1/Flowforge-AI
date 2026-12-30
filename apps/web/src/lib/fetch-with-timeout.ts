export interface FetchRetryOptions {
  retries?: number;
  retryDelayMs?: number;
}

export function isTransientHttpStatus(status: number): boolean {
  return status === 502 || status === 503 || status === 504;
}

export function resolveRetryCount(method: string | undefined, explicitRetries?: number): number {
  if (typeof explicitRetries === 'number') {
    return Math.max(0, explicitRetries);
  }
  const normalized = (method || 'GET').toUpperCase();
  return normalized === 'GET' || normalized === 'HEAD' ? 1 : 0;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function fetchWithTimeout(
  input: RequestInfo | URL,
  init: RequestInit = {},
  timeoutMs = 12_000,
  options: FetchRetryOptions = {},
): Promise<Response> {
  const maxRetries = resolveRetryCount(init.method, options.retries);
  const retryDelayMs = options.retryDelayMs ?? 650;
  const externalSignal = init.signal;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const controller = new AbortController();
    let timedOut = false;

    const onExternalAbort = () => controller.abort();
    if (externalSignal) {
      if (externalSignal.aborted) {
        controller.abort();
      } else {
        externalSignal.addEventListener('abort', onExternalAbort, { once: true });
      }
    }

    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);

    try {
      const response = await fetch(input, {
        ...init,
        signal: controller.signal,
      });

      if (isTransientHttpStatus(response.status) && attempt < maxRetries && !externalSignal?.aborted) {
        await sleep(retryDelayMs);
        continue;
      }

      return response;
    } catch (err) {
      if (externalSignal?.aborted) {
        throw err;
      }

      if (attempt < maxRetries) {
        await sleep(retryDelayMs);
        continue;
      }

      if (timedOut) {
        throw new Error(
          `Request timed out after ${Math.round(timeoutMs / 1000)}s while waiting for the server. Please retry.`,
        );
      }
      throw err;
    } finally {
      clearTimeout(timer);
      if (externalSignal) {
        externalSignal.removeEventListener('abort', onExternalAbort);
      }
    }
  }

  throw new Error('Request failed after automatic retry. Please try again.');
}

export async function readApiError(res: Response, fallback: string): Promise<string> {
  try {
    const body = (await res.json()) as { error?: { message?: string } };
    if (body?.error?.message) return body.error.message;
  } catch {
    // ignore non-JSON error body
  }
  return fallback;
}
