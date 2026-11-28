import type { CredentialVerificationResult } from '../types.js';

export interface ParsedHttpCredential {
  authType: 'bearer_token' | 'api_key' | 'basic_auth';
  token?: string;
  headerName?: string;
  username?: string;
  password?: string;
}

export function parseHttpApiCredential(secretRaw: string, fallbackAuthType?: string): ParsedHttpCredential {
  try {
    const parsed = JSON.parse(secretRaw) as Record<string, unknown>;
    if (parsed && typeof parsed === 'object') {
      const authType = (parsed.authType as ParsedHttpCredential['authType']) ||
        (fallbackAuthType as ParsedHttpCredential['authType']) ||
        'bearer_token';
      return {
        authType,
        token: typeof parsed.token === 'string' ? parsed.token : undefined,
        headerName: typeof parsed.headerName === 'string' && parsed.headerName.trim()
          ? parsed.headerName.trim()
          : 'X-API-Key',
        username: typeof parsed.username === 'string' ? parsed.username : undefined,
        password: typeof parsed.password === 'string' ? parsed.password : undefined,
      };
    }
  } catch {
    // Plain token string
  }

  return {
    authType: (fallbackAuthType as ParsedHttpCredential['authType']) || 'bearer_token',
    token: secretRaw.trim(),
    headerName: 'X-API-Key',
  };
}

export function buildHttpAuthHeaders(
  cred: ParsedHttpCredential,
  overrideAuthType?: string,
  overrideApiKeyHeader?: string,
): { headers: Record<string, string>; secrets: string[] } {
  const mode =
    overrideAuthType && overrideAuthType !== 'none' && overrideAuthType !== 'credential'
      ? overrideAuthType
      : cred.authType;
  const headers: Record<string, string> = {};
  const secrets: string[] = [];

  if (mode === 'api_key' && cred.token) {
    headers[overrideApiKeyHeader?.trim() || cred.headerName || 'X-API-Key'] = cred.token;
    secrets.push(cred.token);
  } else if (mode === 'basic_auth' && (cred.username || cred.password)) {
    const raw = `${cred.username ?? ''}:${cred.password ?? ''}`;
    const encoded = Buffer.from(raw, 'utf8').toString('base64');
    headers.Authorization = `Basic ${encoded}`;
    if (cred.password) secrets.push(cred.password);
    secrets.push(encoded);
  } else if (cred.token) {
    headers.Authorization = `Bearer ${cred.token}`;
    secrets.push(cred.token);
  }

  return { headers, secrets };
}

export async function verifyHttpApiCredential(
  secretRaw: string,
  authType?: string,
): Promise<CredentialVerificationResult> {
  const parsed = parseHttpApiCredential(secretRaw, authType);
  if (parsed.authType === 'basic_auth') {
    if (!parsed.username && !parsed.password) {
      return { healthy: false, healthStatus: 'INVALID', error: 'Basic auth username/password is empty.' };
    }
    return { healthy: true, healthStatus: 'HEALTHY', accountName: parsed.username || 'Basic Auth' };
  }
  if (!parsed.token || parsed.token.trim().length < 3) {
    return { healthy: false, healthStatus: 'INVALID', error: 'API key or token is empty or too short.' };
  }
  return { healthy: true, healthStatus: 'HEALTHY', accountName: parsed.authType };
}
