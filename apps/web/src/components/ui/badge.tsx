import * as React from 'react';

type BadgeTone = 'neutral' | 'violet' | 'emerald' | 'amber' | 'rose';

const TONE_CLASSES: Record<BadgeTone, string> = {
  neutral: 'border-[var(--border)] bg-[var(--surface-elevated)] text-[var(--text-muted)]',
  violet: 'border-violet-500/30 bg-violet-500/10 text-violet-400',
  emerald: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-400',
  amber: 'border-amber-500/30 bg-amber-500/10 text-amber-400',
  rose: 'border-rose-500/30 bg-rose-500/10 text-rose-400',
};

export function Badge({
  children,
  tone = 'neutral',
  className = '',
}: {
  children: React.ReactNode;
  tone?: BadgeTone;
  className?: string;
}) {
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium ${TONE_CLASSES[tone]} ${className}`}
    >
      {children}
    </span>
  );
}
