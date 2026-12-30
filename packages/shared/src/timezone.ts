const LEGACY_TZ_ALIASES: Record<string, string> = {
  'Asia/Calcutta': 'Asia/Kolkata',
  'Asia/Katmandu': 'Asia/Kathmandu',
  'Asia/Rangoon': 'Asia/Yangon',
  'Asia/Saigon': 'Asia/Ho_Chi_Minh',
  'US/Eastern': 'America/New_York',
  'US/Central': 'America/Chicago',
  'US/Mountain': 'America/Denver',
  'US/Pacific': 'America/Los_Angeles',
  'Etc/UTC': 'UTC',
  'Etc/GMT': 'UTC',
};

/**
 * Normalizes legacy IANA aliases (e.g. Asia/Calcutta -> Asia/Kolkata) and verifies validity.
 */
export function normalizeTimezone(tz?: string | null, fallback = 'UTC'): string {
  const raw = String(tz ?? '').trim();
  if (!raw) return fallback;
  const aliased = LEGACY_TZ_ALIASES[raw] ?? raw;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: aliased }).format(new Date());
    return aliased;
  } catch {
    return fallback;
  }
}

export function describeCronSchedule(cron: string, timezone?: string | null): string {
  const tz = normalizeTimezone(timezone, 'UTC');
  const parts = String(cron ?? '').trim().split(/\s+/);
  if (parts.length !== 5) {
    return `Custom cron "${cron}" (${tz})`;
  }
  const [min, hour, dom, mon, dow] = parts;
  const hh = hour?.padStart(2, '0');
  const mm = min?.padStart(2, '0');

  if (min?.startsWith('*/') && hour === '*' && dom === '*' && mon === '*' && dow === '*') {
    return `Every ${min.slice(2)} minutes (${tz})`;
  }
  if (
    dom === '*' &&
    mon === '*' &&
    dow === '*' &&
    hour !== '*' &&
    min !== '*' &&
    /^\d+$/.test(hour ?? '') &&
    /^\d+$/.test(min ?? '')
  ) {
    return `Daily at ${hh}:${mm} (${tz})`;
  }
  if (
    dom === '*' &&
    mon === '*' &&
    dow === '1' &&
    hour !== '*' &&
    /^\d+$/.test(hour ?? '') &&
    /^\d+$/.test(min ?? '')
  ) {
    return `Weekly Monday at ${hh}:${mm} (${tz})`;
  }
  return `Cron ${cron} (${tz})`;
}

/**
 * For a daily UTC cron (e.g. 0 8 * * *), computes the local HH:mm equivalent in `targetTz`
 * so users immediately understand e.g. "08:00 UTC = 13:30 Asia/Kolkata".
 */
export function convertDailyUtcCronToLocalTime(
  cron: string,
  targetTz: string,
): { utcTime: string; localTime: string; timezone: string } | null {
  const normTz = normalizeTimezone(targetTz, 'UTC');
  if (normTz === 'UTC') return null;

  const parts = String(cron ?? '').trim().split(/\s+/);
  if (parts.length !== 5) return null;
  const [minStr, hourStr, dom, mon, dow] = parts;
  if (
    dom !== '*' ||
    mon !== '*' ||
    dow !== '*' ||
    !/^\d+$/.test(minStr ?? '') ||
    !/^\d+$/.test(hourStr ?? '')
  ) {
    return null;
  }

  const h = Number(hourStr);
  const m = Number(minStr);
  if (h < 0 || h > 23 || m < 0 || m > 59) return null;

  const refDate = new Date(Date.UTC(2026, 0, 15, h, m, 0));
  const localTime = new Intl.DateTimeFormat('en-GB', {
    timeZone: normTz,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(refDate);

  return {
    utcTime: `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`,
    localTime,
    timezone: normTz,
  };
}
