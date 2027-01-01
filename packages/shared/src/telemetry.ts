export interface ParsedUserAgent {
  deviceType: 'desktop' | 'mobile' | 'tablet' | 'bot' | 'unknown';
  os: string;
  browser: string;
}

export function parseUserAgentMetadata(rawUa?: string | null): ParsedUserAgent {
  const ua = (rawUa ?? '').trim();
  if (!ua) {
    return { deviceType: 'unknown', os: 'Unknown', browser: 'Unknown' };
  }

  let deviceType: ParsedUserAgent['deviceType'] = 'desktop';
  if (/bot|crawl|spider|slurp|curl|wget|python-requests/i.test(ua)) {
    deviceType = 'bot';
  } else if (/ipad|tablet|playbook|silk|(android(?!.*mobile))/i.test(ua)) {
    deviceType = 'tablet';
  } else if (/mobi|iphone|ipod|android.*mobile|windows phone/i.test(ua)) {
    deviceType = 'mobile';
  }

  let os = 'Unknown';
  if (/windows nt/i.test(ua)) os = 'Windows';
  else if (/iphone|ipad|ipod/i.test(ua)) os = 'iOS';
  else if (/mac os x|macintosh/i.test(ua)) os = 'macOS';
  else if (/android/i.test(ua)) os = 'Android';
  else if (/cros/i.test(ua)) os = 'ChromeOS';
  else if (/linux/i.test(ua)) os = 'Linux';

  let browser = 'Unknown';
  if (/edg\//i.test(ua)) browser = 'Edge';
  else if (/opr\//i.test(ua) || /opera/i.test(ua)) browser = 'Opera';
  else if (/chrome|crios/i.test(ua) && !/edg\//i.test(ua)) browser = 'Chrome';
  else if (/firefox|fxios/i.test(ua)) browser = 'Firefox';
  else if (/safari/i.test(ua) && !/chrome|crios|edg\//i.test(ua)) browser = 'Safari';
  else if (/curl|node|undici|axios/i.test(ua)) browser = 'API Client';

  return { deviceType, os, browser };
}

export function parsePrimaryLanguage(acceptLanguage?: string | null): string | null {
  if (!acceptLanguage) return null;
  const first = acceptLanguage.split(',')[0]?.split(';')[0]?.trim();
  if (!first || first === '*') return null;
  return first.slice(0, 32);
}

/**
 * Truncates an IP address to /24 (IPv4) or /48 (IPv6) so full raw IPs are never stored.
 */
export function truncateIpAddress(rawIp?: string | null): string | null {
  if (!rawIp) return null;
  let ip = rawIp.split(',')[0]?.trim() ?? '';
  if (!ip) return null;
  if (ip.startsWith('::ffff:')) {
    ip = ip.slice(7);
  }
  if (ip === '::1') return '::1/128';

  if (ip.includes('.')) {
    const parts = ip.split('.');
    if (parts.length === 4 && parts.every((p) => /^\d{1,3}$/.test(p))) {
      return `${parts[0]}.${parts[1]}.${parts[2]}.0/24`;
    }
    return null;
  }

  if (ip.includes(':')) {
    const hextets = ip.split(':').filter((h) => h.length > 0);
    if (hextets.length >= 1) {
      return `${hextets.slice(0, 3).join(':')}::/48`;
    }
  }
  return null;
}

export function isTestEmailAddress(email?: string | null): boolean {
  if (!email) return false;
  const normalized = email.trim().toLowerCase();
  return (
    normalized.endsWith('@example.com') ||
    normalized.endsWith('.local') ||
    normalized.endsWith('.test') ||
    /\+test\b/i.test(normalized)
  );
}
