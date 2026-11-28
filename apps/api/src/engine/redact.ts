const SENSITIVE_KEY_PATTERN =
  /^(authorization|x-api-key|api[_-]?key|secret|password|passwd|token|access[_-]?token|refresh[_-]?token|private[_-]?key|cookie|set-cookie)$/i;

export function redactSecrets(value: unknown, extraSecrets: string[] = []): unknown {
  const nonEmptySecrets = extraSecrets.filter((s) => s && s.length >= 4);

  function walk(val: unknown, depth = 0): unknown {
    if (depth > 16) return '[TRUNCATED_DEPTH]';
    if (typeof val === 'string') {
      let out = val.replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{6,}/gi, '$1 [REDACTED]');
      for (const secret of nonEmptySecrets) {
        if (out.includes(secret)) {
          out = out.split(secret).join('[REDACTED]');
        }
      }
      return out;
    }
    if (Array.isArray(val)) {
      return val.map((item) => walk(item, depth + 1));
    }
    if (val !== null && typeof val === 'object') {
      const result: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
        if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
        if (SENSITIVE_KEY_PATTERN.test(k)) {
          result[k] = '[REDACTED]';
        } else {
          result[k] = walk(v, depth + 1);
        }
      }
      return result;
    }
    return val;
  }

  return walk(value);
}

export function truncatePayload(value: unknown, maxBytes = 256 * 1024): unknown {
  if (value === undefined || value === null) return value;
  try {
    const serialized = JSON.stringify(value);
    if (Buffer.byteLength(serialized, 'utf8') <= maxBytes) {
      return value;
    }
    return {
      __truncated: true,
      originalBytes: Buffer.byteLength(serialized, 'utf8'),
      preview: serialized.slice(0, Math.min(2048, maxBytes)),
    };
  } catch {
    return { __unserializable: true };
  }
}
