import { decryptSecret, IntegrationStatus, prisma } from '@flowforge/database';
import type { AppEnv } from '../config/env.js';
import { getValidGoogleAccessToken, type OAuthTokenPayload } from './oauth/google.js';
import { verifyGithubCredential, executeGithubNode } from './providers/github.js';
import { verifyGoogleOAuthCredential, executeGoogleSheetsNode } from './providers/google-sheets.js';
import { executeGmailNode } from './providers/gmail.js';
import { verifyTelegramCredential, executeTelegramNode } from './providers/telegram.js';
import { verifyHttpApiCredential } from './providers/http-api.js';
import type { CredentialVerificationResult } from './types.js';
import type { NodeExecutionContext, NodeExecutorResult } from '../engine/types.js';
import type { ExpressionScope } from '../engine/expressions.js';
import { PermanentNodeError } from '../engine/executors.js';
import { loadEnv } from '../config/env.js';

export function extractCredentialSecretsForRedaction(provider: string, secretRaw: string): string[] {
  const secrets: string[] = [secretRaw];
  try {
    const parsed = JSON.parse(secretRaw) as Record<string, unknown>;
    for (const key of ['token', 'apiKey', 'botToken', 'password', 'accessToken', 'refreshToken']) {
      if (typeof parsed[key] === 'string' && parsed[key].length >= 4) {
        secrets.push(parsed[key] as string);
      }
    }
  } catch {
    // Plain secret string
  }
  return secrets;
}

export async function verifyWorkspaceCredential(
  credentialId: string,
  env: AppEnv,
  fetchFn: typeof fetch = fetch,
): Promise<CredentialVerificationResult> {
  const cred = await prisma.credential.findUnique({ where: { id: credentialId } });
  if (!cred) {
    return { healthy: false, healthStatus: 'INVALID', error: 'Credential not found.' };
  }

  const secretRaw = decryptSecret(
    { encryptedData: cred.encryptedData, iv: cred.iv, authTag: cred.authTag },
    env.ENCRYPTION_KEY,
  );

  let result: CredentialVerificationResult;

  if (cred.provider === 'http_api') {
    result = await verifyHttpApiCredential(secretRaw, cred.authType);
  } else if (cred.provider === 'github') {
    result = await verifyGithubCredential(secretRaw, fetchFn);
  } else if (cred.provider === 'telegram') {
    result = await verifyTelegramCredential(secretRaw, fetchFn);
  } else if (cred.provider === 'google_sheets' || cred.provider === 'gmail') {
    const accessToken = await getValidGoogleAccessToken({
      credentialId: cred.id,
      encryptionKey: env.ENCRYPTION_KEY,
      clientId: env.GOOGLE_CLIENT_ID,
      clientSecret: env.GOOGLE_CLIENT_SECRET,
      fetchFn,
    });
    const requiredScope = cred.provider === 'google_sheets' ? 'spreadsheets' : 'gmail';
    let scopes = cred.scopes;
    try {
      const parsed = JSON.parse(secretRaw) as OAuthTokenPayload;
      if (parsed.scope) scopes = parsed.scope.split(' ').filter(Boolean);
    } catch {
      // ignore
    }
    result = await verifyGoogleOAuthCredential(accessToken, requiredScope, scopes, fetchFn);
  } else if (cred.provider === 'gemini') {
    result =
      secretRaw.trim().length >= 8
        ? { healthy: true, healthStatus: 'HEALTHY', accountName: 'Gemini API Key' }
        : { healthy: false, healthStatus: 'INVALID', error: 'Gemini API key is too short.' };
  } else {
    result = { healthy: true, healthStatus: 'HEALTHY' };
  }

  await prisma.credential.update({
    where: { id: cred.id },
    data: {
      lastVerifiedAt: new Date(),
      healthStatus: result.healthStatus,
      lastError: result.error ?? null,
      ...(result.accountEmail ? { accountEmail: result.accountEmail } : {}),
      ...(result.accountName ? { accountName: result.accountName } : {}),
      ...(result.externalAccountId ? { externalAccountId: result.externalAccountId } : {}),
      ...(result.scopes && result.scopes.length > 0 ? { scopes: result.scopes } : {}),
    },
  });

  await prisma.integration.upsert({
    where: {
      workspaceId_provider: {
        workspaceId: cred.workspaceId,
        provider: cred.provider,
      },
    },
    create: {
      workspaceId: cred.workspaceId,
      provider: cred.provider,
      name: cred.provider,
      status: result.healthy ? IntegrationStatus.CONNECTED : IntegrationStatus.CONFIGURATION_REQUIRED,
      credentialId: cred.id,
      lastCheckedAt: new Date(),
    },
    update: {
      status: result.healthy ? IntegrationStatus.CONNECTED : IntegrationStatus.CONFIGURATION_REQUIRED,
      credentialId: cred.id,
      lastCheckedAt: new Date(),
    },
  });

  return result;
}

export function isIntegrationNodeType(nodeType: string): boolean {
  return (
    nodeType.startsWith('github_') ||
    nodeType.startsWith('google_sheets_') ||
    nodeType.startsWith('gmail_') ||
    nodeType.startsWith('telegram_')
  );
}

export async function executeIntegrationNode(
  nodeType: string,
  credentialId: string | undefined,
  rawConfig: Record<string, unknown>,
  scope: ExpressionScope,
  context: NodeExecutionContext,
  fetchFn: typeof fetch = fetch,
): Promise<NodeExecutorResult> {
  if (!credentialId) {
    throw new PermanentNodeError(`Node "${nodeType}" requires a connected credential.`);
  }
  let secretRaw: string;
  try {
    secretRaw = await context.getCredential(credentialId);
  } catch {
    throw new PermanentNodeError(`Credential "${credentialId}" was not found or could not be decrypted.`);
  }

  if (nodeType.startsWith('github_')) {
    return executeGithubNode(nodeType, rawConfig, scope, context, secretRaw, fetchFn);
  }

  if (nodeType.startsWith('telegram_')) {
    return executeTelegramNode(nodeType, rawConfig, scope, context, secretRaw, fetchFn);
  }

  if (nodeType.startsWith('google_sheets_') || nodeType.startsWith('gmail_')) {
    const env = loadEnv();
    let accessToken = secretRaw;
    try {
      const parsed = JSON.parse(secretRaw) as OAuthTokenPayload;
      if (parsed.accessToken) {
        // Refresh automatically if expired or expiring soon
        const expMs = parsed.expiresAt ? Date.parse(parsed.expiresAt) : Infinity;
        if (expMs - Date.now() <= 60_000) {
          accessToken = await getValidGoogleAccessToken({
            credentialId,
            encryptionKey: env.ENCRYPTION_KEY,
            clientId: env.GOOGLE_CLIENT_ID,
            clientSecret: env.GOOGLE_CLIENT_SECRET,
            fetchFn,
          });
        } else {
          accessToken = parsed.accessToken;
        }
      }
    } catch {
      // Plain access token
    }

    if (nodeType.startsWith('google_sheets_')) {
      return executeGoogleSheetsNode(nodeType, rawConfig, scope, context, accessToken, fetchFn);
    }
    return executeGmailNode(nodeType, rawConfig, scope, context, accessToken, fetchFn);
  }

  throw new PermanentNodeError(`Unknown integration node type "${nodeType}".`);
}
