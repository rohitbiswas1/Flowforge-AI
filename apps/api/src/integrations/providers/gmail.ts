import {
  GmailAddLabelConfigSchema,
  GmailCreateDraftConfigSchema,
  GmailGetMessageConfigSchema,
  GmailSearchMessagesConfigSchema,
  GmailSendMessageConfigSchema,
} from '@flowforge/shared';
import { safeExternalRequest, ProviderApiError } from '../http-client.js';
import type { NodeExecutionContext, NodeExecutorResult } from '../../engine/types.js';
import { resolveTemplateString, type ExpressionScope } from '../../engine/expressions.js';
import { PermanentNodeError, RetryableNodeError } from '../../engine/executors.js';
import { redactSecrets } from '../../engine/redact.js';

export function sanitizeHtmlForEmail(html: string): string {
  return html
    .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, '')
    .replace(/\son[a-z]+\s*=\s*(['"]).*?\1/gi, '')
    .replace(/javascript:/gi, '');
}

function buildRawMimeMessage(params: {
  to: string;
  subject: string;
  body: string;
  isHtml: boolean;
}): string {
  const safeBody = params.isHtml ? sanitizeHtmlForEmail(params.body) : params.body;
  const contentType = params.isHtml ? 'text/html; charset="UTF-8"' : 'text/plain; charset="UTF-8"';
  const lines = [
    `To: ${params.to.replace(/[\r\n]/g, '')}`,
    `Subject: ${params.subject.replace(/[\r\n]/g, '')}`,
    'MIME-Version: 1.0',
    `Content-Type: ${contentType}`,
    '',
    safeBody,
  ];
  return Buffer.from(lines.join('\r\n'), 'utf8').toString('base64url');
}

function mapGmailError(status: number, body: unknown, secrets: string[]): Error {
  const errObj =
    typeof body === 'object' && body !== null && 'error' in body
      ? (body as { error?: { message?: string } }).error
      : undefined;
  const msg = String(redactSecrets(errObj?.message || `Gmail API HTTP ${status}`, secrets));
  if (status === 401) {
    return new PermanentNodeError(`Gmail authentication expired or invalid (401): ${msg}`);
  }
  if (status === 403) {
    return new PermanentNodeError(`Gmail insufficient permissions or scopes (403): ${msg}`);
  }
  if (status === 404) {
    return new PermanentNodeError(`Gmail message or resource not found (404): ${msg}`);
  }
  if (status === 429 || status >= 500) {
    return new RetryableNodeError(`Gmail temporary error (${status}): ${msg}`);
  }
  return new PermanentNodeError(`Gmail error (${status}): ${msg}`);
}

export async function executeGmailNode(
  nodeType: string,
  rawConfig: Record<string, unknown>,
  scope: ExpressionScope,
  context: NodeExecutionContext,
  accessToken: string,
  fetchFn: typeof fetch = fetch,
): Promise<NodeExecutorResult> {
  const secrets = [accessToken];

  async function callGmail(
    url: string,
    method = 'GET',
    body?: unknown,
    isWriteOperation = false,
  ): Promise<Record<string, unknown>> {
    try {
      const res = await safeExternalRequest({
        method,
        url,
        headers: {
          Authorization: `Bearer ${accessToken}`,
          ...(body ? { 'Content-Type': 'application/json' } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
        timeoutMs: 15000,
        isWriteOperation,
        signal: context.signal,
        secretsToRedact: secrets,
        fetchFn,
      });

      if (res.status >= 400) {
        throw mapGmailError(res.status, res.json ?? res.text, secrets);
      }
      return (res.json ?? {}) as Record<string, unknown>;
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
    case 'gmail_search_messages': {
      const cfg = GmailSearchMessagesConfigSchema.parse(rawConfig);
      const q = resolveTemplateString(cfg.query, scope).trim();
      const params = new URLSearchParams({ maxResults: String(cfg.maxResults) });
      if (q) params.set('q', q);
      if (cfg.pageToken.trim()) params.set('pageToken', cfg.pageToken.trim());
      const res = await callGmail(
        `https://gmail.googleapis.com/gmail/v1/users/me/messages?${params.toString()}`,
      );
      const messages = (Array.isArray(res.messages) ? res.messages : []) as Array<{ id: string; threadId: string }>;
      return {
        output: {
          messages,
          count: messages.length,
          nextPageToken: res.nextPageToken ?? null,
        },
        logs: [{ level: 'info', message: `Found ${messages.length} Gmail messages`, timestamp: new Date().toISOString() }],
      };
    }

    case 'gmail_get_message': {
      const cfg = GmailGetMessageConfigSchema.parse(rawConfig);
      const messageId = resolveTemplateString(cfg.messageId, scope).trim();
      if (!messageId) throw new PermanentNodeError('gmail_get_message requires messageId.');
      const msg = await callGmail(
        `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(messageId)}?format=full`,
      );
      const payload = (msg.payload ?? {}) as {
        headers?: Array<{ name?: string; value?: string }>;
        body?: { data?: string };
        parts?: Array<{ mimeType?: string; body?: { data?: string } }>;
      };
      const headerMap: Record<string, string> = {};
      for (const h of payload.headers ?? []) {
        if (h.name && h.value) headerMap[h.name.toLowerCase()] = h.value;
      }
      const rawData =
        payload.body?.data ||
        payload.parts?.find((p) => p.mimeType === 'text/plain')?.body?.data ||
        payload.parts?.[0]?.body?.data ||
        '';
      const bodyText = rawData ? Buffer.from(rawData, 'base64url').toString('utf8') : String(msg.snippet ?? '');

      return {
        output: {
          id: msg.id,
          threadId: msg.threadId,
          labelIds: msg.labelIds ?? [],
          from: headerMap.from ?? '',
          to: headerMap.to ?? '',
          subject: headerMap.subject ?? '',
          date: headerMap.date ?? '',
          snippet: msg.snippet ?? '',
          bodyText,
        },
        logs: [{ level: 'info', message: `Fetched Gmail message ${messageId}`, timestamp: new Date().toISOString() }],
      };
    }

    case 'gmail_create_draft': {
      const cfg = GmailCreateDraftConfigSchema.parse(rawConfig);
      const to = resolveTemplateString(cfg.to, scope).trim();
      const subject = resolveTemplateString(cfg.subject, scope).trim();
      const body = resolveTemplateString(cfg.body, scope);
      if (!to || !subject) {
        throw new PermanentNodeError('gmail_create_draft requires recipient (to) and subject.');
      }
      const raw = buildRawMimeMessage({ to, subject, body, isHtml: cfg.isHtml });
      const res = await callGmail(
        'https://gmail.googleapis.com/gmail/v1/users/me/drafts',
        'POST',
        { message: { raw } },
        true,
      );
      const messageObj = (res.message ?? {}) as { id?: string; threadId?: string };
      return {
        output: {
          draftId: res.id,
          messageId: messageObj.id,
          threadId: messageObj.threadId,
          to,
          subject,
        },
        logs: [{ level: 'info', message: `Created Gmail draft for ${to}`, timestamp: new Date().toISOString() }],
      };
    }

    case 'gmail_send_message': {
      const cfg = GmailSendMessageConfigSchema.parse(rawConfig);
      if (!cfg.approved) {
        throw new PermanentNodeError(
          'Outbound email blocked: "Explicitly Approve Outbound Send" must be enabled on gmail_send_message.',
        );
      }
      const to = resolveTemplateString(cfg.to, scope).trim();
      const subject = resolveTemplateString(cfg.subject, scope).trim();
      const body = resolveTemplateString(cfg.body, scope);
      if (!to || !subject) {
        throw new PermanentNodeError('gmail_send_message requires recipient (to) and subject.');
      }
      const raw = buildRawMimeMessage({ to, subject, body, isHtml: cfg.isHtml });
      // isWriteOperation: true prevents blind retries that could cause duplicate emails
      const res = await callGmail(
        'https://gmail.googleapis.com/gmail/v1/users/me/messages/send',
        'POST',
        { raw },
        true,
      );
      return {
        output: {
          messageId: res.id,
          threadId: res.threadId,
          labelIds: res.labelIds ?? [],
          to,
          subject,
        },
        logs: [{ level: 'info', message: `Sent Gmail message to ${to}`, timestamp: new Date().toISOString() }],
      };
    }

    case 'gmail_add_label': {
      const cfg = GmailAddLabelConfigSchema.parse(rawConfig);
      const messageId = resolveTemplateString(cfg.messageId, scope).trim();
      const addLabelIds = resolveTemplateString(cfg.labelIds, scope)
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      if (!messageId || addLabelIds.length === 0) {
        throw new PermanentNodeError('gmail_add_label requires messageId and labelIds.');
      }
      const res = await callGmail(
        `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(messageId)}/modify`,
        'POST',
        { addLabelIds },
        true,
      );
      return {
        output: {
          messageId: res.id ?? messageId,
          labelIds: res.labelIds ?? addLabelIds,
        },
        logs: [{ level: 'info', message: `Added labels (${addLabelIds.join(', ')}) to ${messageId}`, timestamp: new Date().toISOString() }],
      };
    }

    default:
      throw new PermanentNodeError(`Unsupported Gmail node type "${nodeType}".`);
  }
}
