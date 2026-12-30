'use client';

import * as React from 'react';

const WARMUP_STORAGE_KEY = 'flowforge-api-warmup-ts';
const WARMUP_COOLDOWN_MS = 45_000;

/**
 * Fires a single non-blocking `/api/health` request from public entry pages
 * so a cold backend container starts waking up before login completes.
 */
export function ApiWarmup() {
  React.useEffect(() => {
    try {
      const last = Number(sessionStorage.getItem(WARMUP_STORAGE_KEY) || '0');
      if (Date.now() - last < WARMUP_COOLDOWN_MS) {
        return;
      }
      sessionStorage.setItem(WARMUP_STORAGE_KEY, String(Date.now()));
    } catch {
      // sessionStorage may be unavailable in strict privacy contexts
    }

    fetch('/api/health', { cache: 'no-store', keepalive: true }).catch(() => {
      // Best-effort warm-up ping; errors handled gracefully
    });
  }, []);

  return null;
}
