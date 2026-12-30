'use client';

import * as React from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import { Button } from './button';
import { Card } from './card';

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
