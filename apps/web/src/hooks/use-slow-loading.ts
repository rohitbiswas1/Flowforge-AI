'use client';

import * as React from 'react';

/**
 * Returns true once `isLoading` stays true past `delayMs` (default 3s),
 * letting pages show a clear "Waking up server..." cold-start indicator.
 */
export function useSlowLoading(isLoading: boolean, delayMs = 3000): boolean {
  const [slow, setSlow] = React.useState(false);

  React.useEffect(() => {
    if (!isLoading) {
      setSlow(false);
      return;
    }
    const timer = setTimeout(() => {
      setSlow(true);
    }, delayMs);
    return () => {
      clearTimeout(timer);
    };
  }, [isLoading, delayMs]);

  return slow;
}
