'use client';

import * as React from 'react';
import { AlertTriangle, Loader2, RefreshCw } from 'lucide-react';
import { Button } from './button';
import { Card } from './card';

export function WakingServerNotice({
  show,
  className = '',
}: {
  show: boolean;
  className?: string;
}) {
  if (!show) return null;
  return (
    <div
      role="status"
      aria-live="polite"
      className={`flex items-center gap-2.5 rounded-lg border border-violet-500/30 bg-violet-500/10 px-4 py-2.5 text-xs text-violet-200 ${className}`}
    >
      <Loader2 className="h-4 w-4 shrink-0 animate-spin text-violet-400" />
      <span>
        Waking up server… Cold starts can take up to 30 seconds on initial visit.
      </span>
    </div>
  );
}

export function ErrorRetryState({
  title = 'Could not load data',
  message,
  onRetry,
  retrying = false,
}: {
  title?: string;
  message: string;
  onRetry: () => void;
  retrying?: boolean;
}) {
  return (
    <Card className="flex flex-col items-center justify-center border-rose-500/30 bg-rose-500/5 p-8 text-center">
      <div className="mb-3 flex h-10 w-10 items-center justify-center rounded-full border border-rose-500/30 bg-rose-500/10 text-rose-400">
        <AlertTriangle className="h-5 w-5" />
      </div>
      <h2 className="text-sm font-medium text-[var(--text)]">{title}</h2>
      <p className="mt-1 max-w-md text-xs text-[var(--text-muted)]">{message}</p>
      <Button
        size="sm"
        variant="outline"
        className="mt-4"
        disabled={retrying}
        onClick={onRetry}
      >
        <RefreshCw className={`h-3.5 w-3.5 ${retrying ? 'animate-spin' : ''}`} />
        {retrying ? 'Retrying…' : 'Retry'}
      </Button>
    </Card>
  );
}
