import {
  TelegramGetChatConfigSchema,
  TelegramSendMessageConfigSchema,
  TelegramSendPhotoConfigSchema,
} from '@flowforge/shared';
import { safeExternalRequest, ProviderApiError } from '../http-client.js';
import type { CredentialVerificationResult } from '../types.js';
import type { NodeExecutionContext, NodeExecutorResult } from '../../engine/types.js';
import { resolveTemplateString, type ExpressionScope } from '../../engine/expressions.js';
import { PermanentNodeError, RetryableNodeError } from '../../engine/executors.js';
import { redactSecrets } from '../../engine/redact.js';

function extractBotToken(secretRaw: string): string {
  const trimmed = secretRaw.trim();
  try {
    const parsed = JSON.parse(trimmed) as { botToken?: string; token?: string };
    if (parsed.botToken) return parsed.botToken.trim();
    if (parsed.token) return parsed.token.trim();
  } catch {
    // Plain bot token
  }
  return trimmed;
}

export async function verifyTelegramCredential(
  secretRaw: string,
  fetchFn: typeof fetch = fetch,
): Promise<CredentialVerificationResult> {
  const token = extractBotToken(secretRaw);
  if (!token || !token.includes(':')) {
    return { healthy: false, healthStatus: 'INVALID', error: 'Invalid Telegram bot token format.' };
  }

  try {
    const res = await safeExternalRequest({
      method: 'GET',
      url: `https://api.telegram.org/bot${token}/getMe`,
      maxRetries: 1,
      secretsToRedact: [token],
      fetchFn,
    });

    const data = (res.json ?? {}) as {
      ok?: boolean;
      description?: string;
      result?: { id?: number; username?: string; first_name?: string };
    };

    if (res.status === 401) {
      return { healthy: false, healthStatus: 'INVALID', error: 'Telegram bot token rejected (401).' };
    }
    if (!data.ok || !data.result) {
      return {
        healthy: false,
        healthStatus: 'INVALID',
        error: String(redactSecrets(data.description || 'Telegram getMe failed.', [token])),
      };
    }

    return {
      healthy: true,
      healthStatus: 'HEALTHY',
      accountName: data.result.username ? `@${data.result.username}` : data.result.first_name,
      externalAccountId: data.result.id ? String(data.result.id) : undefined,
    };
  } catch (err) {
    const msg = err instanceof ProviderApiError ? err.message : (err as Error).message;
    return { healthy: false, healthStatus: 'INVALID', error: String(redactSecrets(msg, [token])) };
  }
}

export async function executeTelegramNode(
  nodeType: string,
  rawConfig: Record<string, unknown>,
  scope: ExpressionScope,
  context: NodeExecutionContext,
  secretRaw: string,
  fetchFn: typeof fetch = fetch,
): Promise<NodeExecutorResult> {
  const token = extractBotToken(secretRaw);
  if (!token) {
    throw new PermanentNodeError('Telegram bot token is missing.');
  }
  const secrets = [token];

  async function callTelegram(
    methodName: string,
    payload: Record<string, unknown>,
    isWriteOperation: boolean,
  ): Promise<Record<string, unknown>> {
    try {
      const res = await safeExternalRequest({
        method: 'POST',
        url: `https://api.telegram.org/bot${token}/${methodName}`,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        timeoutMs: 15000,
        isWriteOperation,
        signal: context.signal,
        secretsToRedact: secrets,
        fetchFn,
      });

      const body = (res.json ?? {}) as {
        ok?: boolean;
        error_code?: number;
        description?: string;
        parameters?: { retry_after?: number };
        result?: Record<string, unknown>;
      };

      if (res.status === 429 || body.error_code === 429) {
        const retryAfter = body.parameters?.retry_after;
        throw new RetryableNodeError(
          `Telegram rate limit hit${retryAfter ? ` (retry after ${retryAfter}s)` : ''}.`,
        );
      }

      if (res.status >= 400 || !body.ok) {
        const desc = String(redactSecrets(body.description || `Telegram HTTP ${res.status}`, secrets));
        if (desc.toLowerCase().includes('chat not found') || desc.toLowerCase().includes('bot was blocked')) {
          throw new PermanentNodeError(`Telegram error: ${desc}`);
        }
        throw new PermanentNodeError(`Telegram API error: ${desc}`);
      }

      return body.result ?? {};
    } catch (err) {
      if (err instanceof PermanentNodeError || err instanceof RetryableNodeError) throw err;
      if (err instanceof ProviderApiError) {
        if (err.retryable) throw new RetryableNodeError(err.message);
        throw new PermanentNodeError(err.message);
      }
      throw new PermanentNodeError(String(redactSecrets((err as Error).message, secrets)));
    }
  }

  switch (nodeType) {
    case 'telegram_send_message': {
      const cfg = TelegramSendMessageConfigSchema.parse(rawConfig);
      const chatId = resolveTemplateString(cfg.chatId, scope).trim();
      const text = resolveTemplateString(cfg.text, scope);
      if (!chatId || !text.trim()) {
        throw new PermanentNodeError('telegram_send_message requires chatId and text.');
      }
      const result = await callTelegram(
        'sendMessage',
        {
          chat_id: chatId,
          text,
          ...(cfg.parseMode !== 'Plain' ? { parse_mode: cfg.parseMode } : {}),
          disable_notification: cfg.disableNotification,
        },
        true,
      );
      return {
        output: {
          messageId: result.message_id,
          chatId: (result.chat as { id?: number | string } | undefined)?.id ?? chatId,
          date: result.date,
        },
        logs: [{ level: 'info', message: `Sent Telegram message to chat ${chatId}`, timestamp: new Date().toISOString() }],
      };
    }

    case 'telegram_send_photo': {
      const cfg = TelegramSendPhotoConfigSchema.parse(rawConfig);
      const chatId = resolveTemplateString(cfg.chatId, scope).trim();
      const photoUrl = resolveTemplateString(cfg.photoUrl, scope).trim();
      const caption = cfg.caption ? resolveTemplateString(cfg.caption, scope) : undefined;
      if (!chatId || !photoUrl) {
        throw new PermanentNodeError('telegram_send_photo requires chatId and photoUrl.');
      }
      const result = await callTelegram(
        'sendPhoto',
        {
          chat_id: chatId,
          photo: photoUrl,
          ...(caption ? { caption } : {}),
          ...(cfg.parseMode !== 'Plain' ? { parse_mode: cfg.parseMode } : {}),
        },
        true,
      );
      return {
        output: {
          messageId: result.message_id,
          chatId: (result.chat as { id?: number | string } | undefined)?.id ?? chatId,
          date: result.date,
        },
        logs: [{ level: 'info', message: `Sent Telegram photo to chat ${chatId}`, timestamp: new Date().toISOString() }],
      };
    }

    case 'telegram_get_chat': {
      const cfg = TelegramGetChatConfigSchema.parse(rawConfig);
      const chatId = resolveTemplateString(cfg.chatId, scope).trim();
      if (!chatId) {
        throw new PermanentNodeError('telegram_get_chat requires chatId.');
      }
      const result = await callTelegram('getChat', { chat_id: chatId }, false);
      return {
        output: {
          id: result.id,
          type: result.type,
          title: result.title,
          username: result.username,
        },
        logs: [{ level: 'info', message: `Fetched Telegram chat ${chatId}`, timestamp: new Date().toISOString() }],
      };
    }

    default:
      throw new PermanentNodeError(`Unsupported Telegram node type "${nodeType}".`);
  }
}
