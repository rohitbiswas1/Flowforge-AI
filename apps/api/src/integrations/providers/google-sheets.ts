import { prisma } from '@flowforge/database';
import {
  GoogleSheetsAppendRowsConfigSchema,
  GoogleSheetsCreateSpreadsheetConfigSchema,
  GoogleSheetsFindRowsConfigSchema,
  GoogleSheetsGetRowsConfigSchema,
  GoogleSheetsUpdateRowsConfigSchema,
} from '@flowforge/shared';
import { safeExternalRequest, ProviderApiError } from '../http-client.js';
import type { CredentialVerificationResult } from '../types.js';
import type { NodeExecutionContext, NodeExecutorResult } from '../../engine/types.js';
import { resolveExpressionValue, resolveTemplateString, type ExpressionScope } from '../../engine/expressions.js';
import { PermanentNodeError, RetryableNodeError } from '../../engine/executors.js';
import { redactSecrets } from '../../engine/redact.js';
import { quoteSheetRangeIfNeeded } from '../../services/self-healer.js';

export function extractSpreadsheetId(idOrUrl: string): string {
  const trimmed = idOrUrl.trim();
  const match = trimmed.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
  if (match?.[1]) return match[1];
  return trimmed;
}

export function extractSheetName(range: string): string | null {
  const bangIdx = range.lastIndexOf('!');
  if (bangIdx < 0) return null;
  let name = range.slice(0, bangIdx).trim();
  if (name.startsWith("'") && name.endsWith("'") && name.length >= 2) {
    name = name.slice(1, -1).replace(/''/g, "'");
  }
  return name || null;
}

export function colIndexToLetter(colIndexZeroBased: number): string {
  let n = colIndexZeroBased + 1;
  let result = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    result = String.fromCharCode(65 + rem) + result;
    n = Math.floor((n - 1) / 26);
  }
  return result || 'A';
}

export function inferColumnWidthPx(header: string): number {
  const h = header.trim().toLowerCase().replace(/[_-]+/g, ' ');
  if (/\b(link|url|href|website|apply|html url)\b/.test(h)) return 380;
  if (/\b(title|role|task|position|description|summary|notes|subject)\b/.test(h)) return 360;
  if (/\b(company|org|organization|employer|project|team|location|category|name)\b/.test(h)) return 220;
  if (/\b(date|time|created|status|state|priority|id|sha|type|number)\b/.test(h)) return 140;
  return 200;
}

const DEDUPE_ALIAS_GROUPS: string[][] = [
  ['html_url', 'htmlurl', 'url', 'link', 'issue_link', 'issue link', 'apply_link', 'apply link', 'href'],
  ['created_at', 'createdat', 'created_date', 'created date', 'created', 'date', 'start date', 'start_date'],
  ['author', 'user', 'creator', 'login'],
  ['title', 'name', 'subject'],
  ['state', 'status'],
  ['sha', 'id', 'number'],
];

function expandFieldAliases(field: string): string[] {
  const lower = field.trim().toLowerCase();
  if (!lower) return [];
  const results = new Set<string>([lower, lower.replace(/\s+/g, '_'), lower.replace(/[_-]+/g, ' ')]);
  for (const group of DEDUPE_ALIAS_GROUPS) {
    if (group.includes(lower) || group.includes(lower.replace(/\s+/g, '_')) || group.includes(lower.replace(/[_-]+/g, ' '))) {
      for (const alias of group) results.add(alias);
    }
  }
  return Array.from(results);
}

function findColumnIndexWithAliases(columns: unknown[], targetField: string): number {
  const aliases = new Set(expandFieldAliases(targetField));
  for (let i = 0; i < columns.length; i++) {
    const col = String(columns[i] ?? '').trim().toLowerCase();
    if (!col) continue;
    if (aliases.has(col) || aliases.has(col.replace(/\s+/g, '_')) || aliases.has(col.replace(/[_-]+/g, ' '))) {
      return i;
    }
  }
  return -1;
}

function getObjectFieldWithAliases(obj: Record<string, unknown>, targetField: string): unknown {
  if (Object.prototype.hasOwnProperty.call(obj, targetField) && obj[targetField] !== undefined) {
    return obj[targetField];
  }
  const aliases = new Set(expandFieldAliases(targetField));
  for (const [k, v] of Object.entries(obj)) {
    const kl = k.trim().toLowerCase();
    if ((aliases.has(kl) || aliases.has(kl.replace(/\s+/g, '_'))) && v !== undefined) {
      return v;
    }
  }
  return undefined;
}

function buildRowSignature(row: unknown[]): string {
  return row.map((c) => String(c ?? '').trim()).join('\u0000');
}

export function firstRowMatchesHeaders(firstRow: unknown[] | undefined, headers: string[]): boolean {
  if (!firstRow || headers.length === 0) return false;
  const normalizedFirst = firstRow.map((c) => String(c ?? '').trim().toLowerCase());
  return headers.every((h, idx) => normalizedFirst[idx] === h.trim().toLowerCase());
}

export interface SheetFormattingOptions {
  sheetId: number;
  headers: string[];
  endRowIndex: number;
  hasBasicFilter?: boolean;
  insertHeaderRowAtTop?: boolean;
}

export function buildGoogleSheetsFormattingRequests(
  opts: SheetFormattingOptions,
): Array<Record<string, unknown>> {
  const colCount = Math.max(opts.headers.length, 1);
  const endRowIndex = Math.max(opts.endRowIndex, 2);
  const requests: Array<Record<string, unknown>> = [];

  if (opts.insertHeaderRowAtTop) {
    requests.push({
      insertDimension: {
        range: {
          sheetId: opts.sheetId,
          dimension: 'ROWS',
          startIndex: 0,
          endIndex: 1,
        },
        inheritFromBefore: false,
      },
    });
  }

  // Bold header row with dark navy fill and white text
  requests.push({
    repeatCell: {
      range: {
        sheetId: opts.sheetId,
        startRowIndex: 0,
        endRowIndex: 1,
        startColumnIndex: 0,
        endColumnIndex: colCount,
      },
      cell: {
        userEnteredFormat: {
          backgroundColor: { red: 0.118, green: 0.227, blue: 0.373 },
          horizontalAlignment: 'LEFT',
          verticalAlignment: 'MIDDLE',
          wrapStrategy: 'WRAP',
          textFormat: {
            foregroundColor: { red: 1, green: 1, blue: 1 },
            bold: true,
            fontSize: 10,
          },
        },
      },
      fields:
        'userEnteredFormat(backgroundColor,textFormat,horizontalAlignment,verticalAlignment,wrapStrategy)',
    },
  });

  // Freeze header row
  requests.push({
    updateSheetProperties: {
      properties: {
        sheetId: opts.sheetId,
        gridProperties: {
          frozenRowCount: 1,
        },
      },
      fields: 'gridProperties.frozenRowCount',
    },
  });

  // Sensible column widths based on column type
  for (let colIdx = 0; colIdx < colCount; colIdx++) {
    const headerLabel = opts.headers[colIdx] ?? `Column ${colIdx + 1}`;
    requests.push({
      updateDimensionProperties: {
        range: {
          sheetId: opts.sheetId,
          dimension: 'COLUMNS',
          startIndex: colIdx,
          endIndex: colIdx + 1,
        },
        properties: {
          pixelSize: inferColumnWidthPx(headerLabel),
        },
        fields: 'pixelSize',
      },
    });
  }

  // Reset data rows to clean white background & readable dark non-bold text with wrapping and top alignment
  requests.push({
    repeatCell: {
      range: {
        sheetId: opts.sheetId,
        startRowIndex: 1,
        endRowIndex,
        startColumnIndex: 0,
        endColumnIndex: colCount,
      },
      cell: {
        userEnteredFormat: {
          backgroundColor: { red: 1, green: 1, blue: 1 },
          horizontalAlignment: 'LEFT',
          verticalAlignment: 'TOP',
          wrapStrategy: 'WRAP',
          textFormat: {
            foregroundColor: { red: 0.12, green: 0.14, blue: 0.18 },
            bold: false,
            fontSize: 10,
          },
        },
      },
      fields:
        'userEnteredFormat(backgroundColor,textFormat,horizontalAlignment,verticalAlignment,wrapStrategy)',
    },
  });

  // Add basic filter on header row if one does not already exist
  if (!opts.hasBasicFilter) {
    requests.push({
      setBasicFilter: {
        filter: {
          range: {
            sheetId: opts.sheetId,
            startRowIndex: 0,
            endRowIndex,
            startColumnIndex: 0,
            endColumnIndex: colCount,
          },
        },
      },
    });
  }

  return requests;
}

export function parseA1Range(range: string): {
  sheetPrefix: string;
  startCol: string;
  startRow: number | null;
  endCol: string;
  endRow: number | null;
} {
  const bangIdx = range.lastIndexOf('!');
  const sheetPrefix = bangIdx >= 0 ? range.slice(0, bangIdx + 1) : '';
  const cellPart = (bangIdx >= 0 ? range.slice(bangIdx + 1) : range).trim();
  const match = /^([A-Z]+)(\d*)(?::([A-Z]+)(\d*))?$/i.exec(cellPart);
  if (!match) {
    return { sheetPrefix, startCol: 'A', startRow: null, endCol: 'Z', endRow: null };
  }
  const startCol = (match[1] ?? 'A').toUpperCase();
  const startRow = match[2] ? Number(match[2]) : null;
  const endCol = (match[3] ?? startCol).toUpperCase();
  const endRow = match[4] ? Number(match[4]) : null;
  return { sheetPrefix, startCol, startRow, endCol, endRow };
}

export function findLastNonEmptyRow(values: unknown[][]): number {
  let last = 0;
  for (let i = 0; i < values.length; i++) {
    const row = values[i];
    if (
      Array.isArray(row) &&
      row.some((cell) => cell !== undefined && cell !== null && String(cell).trim() !== '')
    ) {
      last = i + 1;
    }
  }
  return last;
}

export function sanitizeSheetCell(value: unknown, escapeFormulaInjection: boolean): string | number | boolean {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  const str = typeof value === 'object' ? JSON.stringify(value) : String(value);
  if (escapeFormulaInjection && /^[=+\-@\t\r]/.test(str)) {
    return `'${str}`;
  }
  return str;
}

export function normalizeDateToYyyyMmDd(value: unknown): string {
  if (typeof value === 'number' && Number.isFinite(value) && value > 20000 && value < 80000) {
    // Google Sheets / Excel serial date (epoch 1899-12-30)
    const utcMs = Date.UTC(1899, 11, 30) + Math.round(value) * 86400_000;
    return new Date(utcMs).toISOString().slice(0, 10);
  }
  const str = String(value ?? '').trim();
  const isoMatch = str.match(/^(\d{4}-\d{2}-\d{2})([T\s].*)?$/);
  if (isoMatch?.[1]) return isoMatch[1];
  const numericSerial = Number(str);
  if (/^\d{5}(\.\d+)?$/.test(str) && numericSerial > 20000 && numericSerial < 80000) {
    const utcMs = Date.UTC(1899, 11, 30) + Math.round(numericSerial) * 86400_000;
    return new Date(utcMs).toISOString().slice(0, 10);
  }
  return str;
}

function unwrapArrayPayload(rawValues: unknown): unknown {
  const unwrapped = rawValues;
  if (!Array.isArray(unwrapped) && unwrapped && typeof unwrapped === 'object') {
    const rec = unwrapped as Record<string, unknown>;
    for (const key of [
      'values',
      'rows',
      'records',
      'issues',
      'commits',
      'repositories',
      'pullRequests',
      'messages',
      'matches',
      'items',
      'data',
    ]) {
      if (Array.isArray(rec[key])) {
        return rec[key];
      }
    }
    if (typeof rec.text === 'string') {
      const cleaned = rec.text
        .trim()
        .replace(/^```(?:json)?\s*/i, '')
        .replace(/\s*```$/i, '')
        .trim();
      if (cleaned.startsWith('[') || cleaned.startsWith('{')) {
        try {
          const parsed = JSON.parse(cleaned) as unknown;
          if (Array.isArray(parsed)) return parsed;
          return unwrapArrayPayload(parsed);
        } catch {
          // fall through
        }
      }
    }
  }
  return unwrapped;
}

function normalizeRowsTo2DArray(
  rawValues: unknown,
  escapeFormulaInjection: boolean,
  columnOrderCsv = '',
): Array<Array<string | number | boolean>> {
  const unwrapped = unwrapArrayPayload(rawValues);
  const explicitCols = columnOrderCsv
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  const mapObjectToRow = (obj: Record<string, unknown>, keys: string[]) =>
    keys.map((k) => {
      const val = getObjectFieldWithAliases(obj, k);
      const normalized = /date/i.test(k) && val ? normalizeDateToYyyyMmDd(val) : val;
      return sanitizeSheetCell(normalized, escapeFormulaInjection);
    });

  if (!Array.isArray(unwrapped)) {
    if (unwrapped && typeof unwrapped === 'object' && Object.keys(unwrapped).length > 0) {
      const rec = unwrapped as Record<string, unknown>;
      const keys = explicitCols.length > 0 ? explicitCols : Object.keys(rec);
      return [mapObjectToRow(rec, keys)];
    }
    throw new PermanentNodeError('Google Sheets values must be a JSON array of rows or objects.');
  }
  if (unwrapped.length === 0) return [];
  if (Array.isArray(unwrapped[0])) {
    return (unwrapped as unknown[][]).map((row) =>
      row.map((cell) => sanitizeSheetCell(cell, escapeFormulaInjection)),
    );
  }
  if (typeof unwrapped[0] === 'object' && unwrapped[0] !== null) {
    const keys =
      explicitCols.length > 0
        ? explicitCols
        : Object.keys(unwrapped[0] as Record<string, unknown>);
    return (unwrapped as Array<Record<string, unknown>>).map((obj) => mapObjectToRow(obj, keys));
  }
  return [unwrapped.map((cell) => sanitizeSheetCell(cell, escapeFormulaInjection))];
}

function mapSheetsError(status: number, body: unknown, secrets: string[]): Error {
  const errObj =
    typeof body === 'object' && body !== null && 'error' in body
      ? (body as { error?: { message?: string } }).error
      : undefined;
  const msg = String(redactSecrets(errObj?.message || `Google Sheets API HTTP ${status}`, secrets));

  if (status === 401) {
    return new PermanentNodeError(`Google Sheets authentication expired or invalid (401): ${msg}`);
  }
  if (status === 403) {
    return new PermanentNodeError(`Google Sheets insufficient permissions (403): ${msg}`);
  }
  if (status === 404) {
    return new PermanentNodeError(`Spreadsheet not found (404): ${msg}`);
  }
  if (status === 400) {
    return new PermanentNodeError(`Invalid Google Sheets range or request (400): ${msg}`);
  }
  if (status === 429 || status >= 500) {
    return new RetryableNodeError(`Google Sheets temporary error (${status}): ${msg}`);
  }
  return new PermanentNodeError(`Google Sheets error (${status}): ${msg}`);
}

export async function verifyGoogleOAuthCredential(
  accessToken: string,
  requiredScopeSubstring: string,
  scopes: string[],
  fetchFn: typeof fetch = fetch,
): Promise<CredentialVerificationResult> {
  if (!accessToken) {
    return { healthy: false, healthStatus: 'INVALID', error: 'Access token is missing.' };
  }

  try {
    const res = await safeExternalRequest({
      method: 'GET',
      url: 'https://www.googleapis.com/oauth2/v3/userinfo',
      headers: { Authorization: `Bearer ${accessToken}` },
      maxRetries: 1,
      secretsToRedact: [accessToken],
      fetchFn,
    });

    if (res.status === 401) {
      return { healthy: false, healthStatus: 'EXPIRED', error: 'Google access token expired or revoked.' };
    }
    if (res.status >= 400) {
      return { healthy: false, healthStatus: 'INVALID', error: `Google userinfo returned HTTP ${res.status}.` };
    }

    const user = (res.json ?? {}) as { email?: string; name?: string; sub?: string };
    const hasScope =
      scopes.length === 0 || scopes.some((s) => s.includes(requiredScopeSubstring));

    if (!hasScope) {
      return {
        healthy: false,
        healthStatus: 'INSUFFICIENT_SCOPES',
        accountEmail: user.email,
        accountName: user.name,
        externalAccountId: user.sub,
        scopes,
        error: `Missing required Google scope containing "${requiredScopeSubstring}".`,
      };
    }

    return {
      healthy: true,
      healthStatus: 'HEALTHY',
      accountEmail: user.email,
      accountName: user.name,
      externalAccountId: user.sub,
      scopes,
    };
  } catch (err) {
    const msg = err instanceof ProviderApiError ? err.message : (err as Error).message;
    return { healthy: false, healthStatus: 'INVALID', error: String(redactSecrets(msg, [accessToken])) };
  }
}

export async function executeGoogleSheetsNode(
  nodeType: string,
  rawConfig: Record<string, unknown>,
  scope: ExpressionScope,
  context: NodeExecutionContext,
  accessToken: string,
  fetchFn: typeof fetch = fetch,
): Promise<NodeExecutorResult> {
  const secrets = [accessToken];

  async function callSheets(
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
        throw mapSheetsError(res.status, res.json ?? res.text, secrets);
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
    case 'google_sheets_get_rows': {
      const cfg = GoogleSheetsGetRowsConfigSchema.parse(rawConfig);
      const spreadsheetId = extractSpreadsheetId(resolveTemplateString(cfg.spreadsheetIdOrUrl, scope));
      if (!spreadsheetId) throw new PermanentNodeError('Spreadsheet ID or URL is required.');
      const range = resolveTemplateString(cfg.range, scope).trim();
      const data = await callSheets(
        `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(range)}?valueRenderOption=FORMATTED_VALUE&dateTimeRenderOption=FORMATTED_STRING`,
      );
      const rawRows = (Array.isArray(data.values) ? data.values : []) as string[][];
      const limited = rawRows.slice(0, cfg.maxRows + (cfg.headerRow ? 1 : 0));

      if (cfg.headerRow && limited.length > 0) {
        const headers = limited[0]!.map((h, idx) => String(h || `col_${idx + 1}`));
        const rows = limited.slice(1).map((r) => {
          const obj: Record<string, unknown> = {};
          headers.forEach((h, idx) => {
            const cell = r[idx] ?? '';
            obj[h] = /date/i.test(h) && cell !== '' ? normalizeDateToYyyyMmDd(cell) : cell;
          });
          return obj;
        });
        return {
          output: { headers, rows, count: rows.length, metrics: { fetched: rows.length } },
          logs: [{ level: 'info', message: `Read ${rows.length} rows from Google Sheets`, timestamp: new Date().toISOString() }],
        };
      }

      return {
        output: { rows: limited, count: limited.length },
        logs: [{ level: 'info', message: `Read ${limited.length} rows from Google Sheets`, timestamp: new Date().toISOString() }],
      };
    }

    case 'google_sheets_append_rows': {
      const cfg = GoogleSheetsAppendRowsConfigSchema.parse(rawConfig);
      const spreadsheetId = extractSpreadsheetId(resolveTemplateString(cfg.spreadsheetIdOrUrl, scope));
      if (!spreadsheetId) throw new PermanentNodeError('Spreadsheet ID or URL is required.');
      const range = quoteSheetRangeIfNeeded(resolveTemplateString(cfg.range, scope).trim());
      const resolvedValues = resolveExpressionValue(cfg.valuesJson, scope);
      if (resolvedValues === undefined || resolvedValues === null || resolvedValues === '') {
        throw new PermanentNodeError(
          `Google Sheets values expression "${cfg.valuesJson}" resolved to empty/undefined. Check upstream node output.`,
        );
      }
      const parsedValues =
        typeof resolvedValues === 'string' ? (JSON.parse(resolvedValues) as unknown) : resolvedValues;
      const unwrappedItems = unwrapArrayPayload(parsedValues);
      const totalFetched = Array.isArray(unwrappedItems) ? unwrappedItems.length : 1;

      if (Array.isArray(unwrappedItems) && unwrappedItems.length === 0) {
        return {
          output: {
            updatedRange: range,
            updatedRows: 0,
            skippedDuplicates: false,
            metrics: { fetched: 0, processed: 0, inserted: 0, skipped: 0, failed: 0 },
          },
          logs: [{ level: 'info', message: 'Empty dataset — no rows to append (no-op)', timestamp: new Date().toISOString() }],
        };
      }

      const sheetTab = range.split('!')[0] || 'Sheet1';
      const scopeKey = `google_sheets:${spreadsheetId}:${sheetTab}`;
      const isUuidWorkspace = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
        context.workspaceId,
      );

      let itemsToWrite: unknown = unwrappedItems;
      const newUniqueKeys: string[] = [];
      let skippedCount = 0;
      let skippedInSheet = 0;
      let skippedInBatch = 0;
      let missingKeyCount = 0;
      let cachedSheetRows: unknown[][] | null = null;
      let preResolvedSheetId: number | undefined;
      let preResolvedHasBasicFilter = false;
      let tabAutoCreated = false;
      const targetSheetNamePre = extractSheetName(range);

      if (targetSheetNamePre) {
        try {
          const meta = await callSheets(
            `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}?fields=sheets(properties(sheetId,title),basicFilter)`,
          );
          if (Array.isArray(meta.sheets) && meta.sheets.length > 0) {
            const sheetsList = meta.sheets as Array<{
              properties?: { sheetId?: number; title?: string };
              basicFilter?: unknown;
            }>;
            const matched =
              sheetsList.find((s) => s.properties?.title === targetSheetNamePre) ??
              sheetsList.find(
                (s) => s.properties?.title?.toLowerCase() === targetSheetNamePre.toLowerCase(),
              );
            if (matched?.properties && typeof matched.properties.sheetId === 'number') {
              preResolvedSheetId = matched.properties.sheetId;
              preResolvedHasBasicFilter = Boolean(matched.basicFilter);
            } else {
              const addRes = await callSheets(
                `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}:batchUpdate`,
                'POST',
                {
                  requests: [{ addSheet: { properties: { title: targetSheetNamePre } } }],
                },
                true,
              );
              const replies = (Array.isArray(addRes.replies) ? addRes.replies : []) as Array<{
                addSheet?: { properties?: { sheetId?: number } };
              }>;
              preResolvedSheetId = replies[0]?.addSheet?.properties?.sheetId;
              preResolvedHasBasicFilter = false;
              tabAutoCreated = true;
              cachedSheetRows = [];
            }
          }
        } catch {
          // Non-fatal: continue with append; formatting step will also attempt resolution
        }
      }

      const explicitCols = cfg.columnOrder
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);

      // Read existing sheet rows when dedupeKeyField is set or when checking headers/full-row duplicates
      const keyField = cfg.dedupeKeyField.trim();
      const shouldPreReadSheet =
        cachedSheetRows === null &&
        (Boolean(keyField) || cfg.includeHeaders || explicitCols.length > 0 || cfg.insertionMode === 'first_empty_row');

      if (shouldPreReadSheet) {
        try {
          const existingData = await callSheets(
            `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(range)}?valueRenderOption=FORMATTED_VALUE`,
          );
          cachedSheetRows = (Array.isArray(existingData.values) ? existingData.values : []) as unknown[][];
        } catch {
          // Live sheet read failed transiently (or test mock only handles POST)
        }
      }

      // Persistent + live-sheet duplicate prevention (keyed dedupe with alias resolution + full-row fallback)
      if (Array.isArray(unwrappedItems) && (keyField || (cachedSheetRows && cachedSheetRows.length > 0))) {
        const existingKeys = new Set<string>();
        const existingRowSignatures = new Set<string>();
        let keyColIdx = -1;
        let existingHasMissingKeyCells = false;

        if (cachedSheetRows && cachedSheetRows.length > 0) {
          const firstRow = cachedSheetRows[0] ?? [];
          const firstRowStrs = firstRow.map((c) => String(c ?? '').trim());
          const headerColIdx = keyField ? findColumnIndexWithAliases(firstRowStrs, keyField) : -1;
          const configuredColIdx = keyField ? findColumnIndexWithAliases(explicitCols, keyField) : -1;
          const hasHeaderRow =
            firstRowStrs.some((c) => c !== '') &&
            (headerColIdx >= 0 ||
              (explicitCols.length > 0 &&
                explicitCols.some((c, i) => {
                  const cell = (firstRowStrs[i] ?? '').toLowerCase();
                  return cell !== '' && expandFieldAliases(c).includes(cell);
                })) ||
              firstRowStrs.every((c) => c === '' || !/^https?:\/\//i.test(c)));

          keyColIdx = headerColIdx >= 0 ? headerColIdx : configuredColIdx;

          const dataRows = hasHeaderRow ? cachedSheetRows.slice(1) : cachedSheetRows;
          let nonEmptyDataRowCount = 0;
          for (const row of dataRows) {
            if (!Array.isArray(row)) continue;
            const hasAnyValue = row.some(
              (cell) => cell !== undefined && cell !== null && String(cell).trim() !== '',
            );
            if (!hasAnyValue) continue;

            // Always capture full-row signature as fallback when key column is missing/empty
            const trimmedRow = row.map((cell) => sanitizeSheetCell(cell, cfg.escapeFormulaInjection));
            existingRowSignatures.add(buildRowSignature(trimmedRow));

            if (keyField && keyColIdx >= 0) {
              const cellVal = String(row[keyColIdx] ?? '').trim();
              if (cellVal) {
                nonEmptyDataRowCount++;
                existingKeys.add(cellVal);
              } else {
                existingHasMissingKeyCells = true;
              }
            } else {
              nonEmptyDataRowCount++;
              if (keyField) {
                existingHasMissingKeyCells = true;
                for (const cell of row) {
                  const s = String(cell ?? '').trim();
                  if (s) existingKeys.add(s);
                }
              }
            }
          }

          if (keyField && isUuidWorkspace) {
            if (nonEmptyDataRowCount === 0) {
              await prisma.deduplicationRecord.deleteMany({
                where: { workspaceId: context.workspaceId, scopeKey },
              });
            } else if (keyColIdx >= 0 && !existingHasMissingKeyCells) {
              await prisma.deduplicationRecord.deleteMany({
                where: {
                  workspaceId: context.workspaceId,
                  scopeKey,
                  uniqueKey: { notIn: Array.from(existingKeys) },
                },
              });
            } else {
              const candidateKeys = unwrappedItems
                .map((item) =>
                  item && typeof item === 'object'
                    ? String(getObjectFieldWithAliases(item as Record<string, unknown>, keyField) ?? '').trim()
                    : '',
                )
                .filter(Boolean);
              if (candidateKeys.length > 0) {
                const persisted = await prisma.deduplicationRecord.findMany({
                  where: { workspaceId: context.workspaceId, scopeKey, uniqueKey: { in: candidateKeys } },
                  select: { uniqueKey: true },
                });
                for (const p of persisted) existingKeys.add(p.uniqueKey);
              }
            }
          }
        } else if (keyField && isUuidWorkspace) {
          // Live sheet read failed/unavailable -> fall back to persistent DB dedupe
          const candidateKeys = unwrappedItems
            .map((item) =>
              item && typeof item === 'object'
                ? String(getObjectFieldWithAliases(item as Record<string, unknown>, keyField) ?? '').trim()
                : '',
            )
            .filter(Boolean);
          if (candidateKeys.length > 0) {
            const persisted = await prisma.deduplicationRecord.findMany({
              where: { workspaceId: context.workspaceId, scopeKey, uniqueKey: { in: candidateKeys } },
              select: { uniqueKey: true },
            });
            for (const p of persisted) existingKeys.add(p.uniqueKey);
          }
        }

        if (keyField || existingRowSignatures.size > 0) {
          const seenInBatch = new Set<string>();
          const seenRowSigsInBatch = new Set<string>();
          const filtered: unknown[] = [];

          for (const item of unwrappedItems) {
            const candidateRows = normalizeRowsTo2DArray([item], cfg.escapeFormulaInjection, cfg.columnOrder);
            const rowSig = candidateRows[0] ? buildRowSignature(candidateRows[0]) : '';

            if (keyField) {
              const keyVal =
                item && typeof item === 'object' && !Array.isArray(item)
                  ? String(getObjectFieldWithAliases(item as Record<string, unknown>, keyField) ?? '').trim()
                  : '';

              if (keyVal && existingKeys.has(keyVal)) {
                skippedCount++;
                skippedInSheet++;
                continue;
              }
              if (keyVal && seenInBatch.has(keyVal)) {
                skippedCount++;
                skippedInBatch++;
                continue;
              }
              // Fall back to full-row comparison if dedupe key column is missing/empty in sheet or missing on item
              if ((!keyVal || keyColIdx < 0 || existingHasMissingKeyCells) && rowSig) {
                if (existingRowSignatures.has(rowSig)) {
                  skippedCount++;
                  skippedInSheet++;
                  continue;
                }
                if (seenRowSigsInBatch.has(rowSig)) {
                  skippedCount++;
                  skippedInBatch++;
                  continue;
                }
              }

              if (!keyVal) {
                missingKeyCount++;
              } else {
                seenInBatch.add(keyVal);
                newUniqueKeys.push(keyVal);
              }
              if (rowSig) seenRowSigsInBatch.add(rowSig);
              filtered.push(item);
            } else if (rowSig && existingRowSignatures.size > 0) {
              // No dedupeKeyField configured, but sheet already has rows -> compare full rows to prevent exact duplicates on rerun
              if (existingRowSignatures.has(rowSig)) {
                skippedCount++;
                skippedInSheet++;
                continue;
              }
              if (seenRowSigsInBatch.has(rowSig)) {
                skippedCount++;
                skippedInBatch++;
                continue;
              }
              seenRowSigsInBatch.add(rowSig);
              filtered.push(item);
            } else {
              filtered.push(item);
            }
          }
          itemsToWrite = filtered;
        }
      }

      const rows = normalizeRowsTo2DArray(
        itemsToWrite,
        cfg.escapeFormulaInjection,
        cfg.columnOrder,
      );

      const inferredObjHeaders =
        explicitCols.length > 0
          ? explicitCols
          : Array.isArray(unwrappedItems) &&
              unwrappedItems.length > 0 &&
              typeof unwrappedItems[0] === 'object' &&
              unwrappedItems[0] !== null &&
              !Array.isArray(unwrappedItems[0])
            ? Object.keys(unwrappedItems[0] as Record<string, unknown>)
            : [];

      if (rows.length === 0) {
        if (totalFetched > 0 && skippedCount === 0) {
          throw new PermanentNodeError(
            `Google Sheets write aborted: ${totalFetched} input record(s) produced 0 writable rows.`,
          );
        }
        // Repair formatting on existing rows even when all incoming rows were skipped as duplicates
        if (skippedCount > 0 && cachedSheetRows && cachedSheetRows.length > 1) {
          try {
            const targetSheetName = extractSheetName(range);
            let sheetId = preResolvedSheetId;
            let hasBasicFilter = preResolvedHasBasicFilter;
            if (typeof sheetId !== 'number') {
              const meta = await callSheets(
                `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}?fields=sheets(properties(sheetId,title),basicFilter)`,
              );
              const sheetsList = (Array.isArray(meta.sheets) ? meta.sheets : []) as Array<{
                properties?: { sheetId?: number; title?: string };
                basicFilter?: unknown;
              }>;
              const matchedSheet = targetSheetName
                ? sheetsList.find((s) => s.properties?.title === targetSheetName) ??
                  sheetsList.find((s) => s.properties?.title?.toLowerCase() === targetSheetName.toLowerCase())
                : sheetsList[0];
              sheetId = matchedSheet?.properties?.sheetId;
              hasBasicFilter = Boolean(matchedSheet?.basicFilter);
            }
            if (typeof sheetId === 'number') {
              const existingHeaders = (cachedSheetRows[0] ?? inferredObjHeaders).map((c, i) =>
                String(c || `Column ${i + 1}`),
              );
              const requests = buildGoogleSheetsFormattingRequests({
                sheetId,
                headers: existingHeaders.length > 0 ? existingHeaders : ['Column 1'],
                endRowIndex: Math.max(findLastNonEmptyRow(cachedSheetRows), 2),
                hasBasicFilter,
                insertHeaderRowAtTop: false,
              });
              await callSheets(
                `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}:batchUpdate`,
                'POST',
                { requests },
                true,
              );
            }
          } catch {
            // Non-fatal formatting repair on no-op rerun
          }
        }
        return {
          output: {
            updatedRange: range,
            updatedRows: 0,
            skippedDuplicates: skippedCount > 0,
            skippedInSheet,
            skippedInBatch,
            missingKeyCount,
            metrics: {
              fetched: totalFetched,
              processed: totalFetched,
              inserted: 0,
              skipped: skippedCount,
              failed: 0,
            },
          },
          logs: [{ level: 'info', message: `Skipped ${skippedCount} duplicate row(s) (sheet=${skippedInSheet}, batch=${skippedInBatch}); nothing appended`, timestamp: new Date().toISOString() }],
        };
      }

      const shouldEnsureHeader = explicitCols.length > 0 || cfg.includeHeaders;
      let finalRows = rows;
      if (shouldEnsureHeader && inferredObjHeaders.length > 0) {
        // Only write header if the tab is completely empty (row 1 has no non-empty cells)
        const nonEmptyCount = findLastNonEmptyRow(cachedSheetRows ?? []);
        const row1HasHeader =
          Array.isArray(cachedSheetRows?.[0]) &&
          cachedSheetRows[0]!.some((c) => c !== undefined && c !== null && String(c).trim() !== '');
        if (nonEmptyCount === 0 && !row1HasHeader) {
          finalRows = [inferredObjHeaders, ...rows];
        }
      }

      const effectiveInputOption = cfg.valueInputOption;
      let targetRange = range;
      let result: Record<string, unknown>;

      if (cfg.insertionMode === 'first_empty_row') {
        const parsed = parseA1Range(range);
        const lastNonEmpty = findLastNonEmptyRow(cachedSheetRows ?? []);
        const baseStartRow = parsed.startRow ?? 1;
        const writeStartRow = baseStartRow + lastNonEmpty;
        const writeEndRow = writeStartRow + finalRows.length - 1;
        targetRange = `${parsed.sheetPrefix}${parsed.startCol}${writeStartRow}:${parsed.endCol}${writeEndRow}`;
        result = await callSheets(
          `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(targetRange)}?valueInputOption=${effectiveInputOption}`,
          'PUT',
          { values: finalRows },
          true,
        );
      } else if (cfg.insertionMode === 'explicit_range') {
        result = await callSheets(
          `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(range)}?valueInputOption=${effectiveInputOption}`,
          'PUT',
          { values: finalRows },
          true,
        );
      } else {
        result = await callSheets(
          `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(range)}:append?valueInputOption=${effectiveInputOption}&insertDataOption=INSERT_ROWS`,
          'POST',
          { values: finalRows },
          true,
        );
      }

      if (isUuidWorkspace && newUniqueKeys.length > 0) {
        await prisma.deduplicationRecord.createMany({
          data: newUniqueKeys.map((uniqueKey) => ({
            workspaceId: context.workspaceId,
            scopeKey,
            uniqueKey,
          })),
          skipDuplicates: true,
        });
      }

      const updates = (result.updates ?? {}) as { updatedRange?: string; updatedRows?: number };
      const actualUpdatedRange = String(updates.updatedRange ?? result.updatedRange ?? targetRange);
      const inserted = Number(updates.updatedRows ?? result.updatedRows ?? finalRows.length);

      let verified = false;
      let verifiedRowCount: number | null = null;
      if (cfg.verifyWrite) {
        if (inserted < finalRows.length) {
          throw new PermanentNodeError(
            `Google Sheets write verification failed: expected ${finalRows.length} rows, API reported ${inserted}.`,
          );
        }
        try {
          const readback = await callSheets(
            `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(actualUpdatedRange)}`,
          );
          if (Array.isArray(readback.values)) {
            verifiedRowCount = findLastNonEmptyRow(readback.values as unknown[][]);
            if (
              cfg.insertionMode !== 'append' &&
              verifiedRowCount < finalRows.length
            ) {
              throw new PermanentNodeError(
                `Google Sheets readback verification failed: expected ${finalRows.length} rows in "${actualUpdatedRange}", found ${verifiedRowCount}.`,
              );
            }
            verified = true;
          }
        } catch (err) {
          if (err instanceof PermanentNodeError && err.message.includes('readback verification failed')) {
            throw err;
          }
          // Non-fatal if readback endpoint is unreachable, API response already confirmed count
        }
      }

      let formattingApplied = false;
      let formattingError: string | undefined;
      try {
        const targetSheetName = extractSheetName(range);
        let sheetId = preResolvedSheetId;
        let hasBasicFilter = preResolvedHasBasicFilter;

        if (typeof sheetId !== 'number') {
          const meta = await callSheets(
            `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}?fields=sheets(properties(sheetId,title),basicFilter)`,
          );
          const sheetsList = (Array.isArray(meta.sheets) ? meta.sheets : []) as Array<{
            properties?: { sheetId?: number; title?: string };
            basicFilter?: unknown;
          }>;
          const matchedSheet = targetSheetName
            ? sheetsList.find((s) => s.properties?.title === targetSheetName) ??
              sheetsList.find((s) => s.properties?.title?.toLowerCase() === targetSheetName.toLowerCase())
            : sheetsList[0];

          sheetId = matchedSheet?.properties?.sheetId;
          hasBasicFilter = Boolean(matchedSheet?.basicFilter);
        }

        if (typeof sheetId !== 'number') {
          throw new Error(
            targetSheetName
              ? `Could not resolve sheetId for target sheet "${targetSheetName}".`
              : 'Could not resolve sheetId from spreadsheet metadata.',
          );
        }

        const headersForFormatting =
          cachedSheetRows?.[0] && cachedSheetRows[0].some((c) => String(c ?? '').trim() !== '')
            ? cachedSheetRows[0].map((c, i) => String(c || `Column ${i + 1}`))
            : inferredObjHeaders.length > 0
              ? inferredObjHeaders
              : Array.from({ length: finalRows[0]?.length ?? 1 }, (_, i) => `Column ${i + 1}`);
        const parsedUpdated = parseA1Range(actualUpdatedRange);
        const existingLastRow = findLastNonEmptyRow(cachedSheetRows ?? []);
        const estimatedEndRow = Math.max(
          parsedUpdated.endRow ?? finalRows.length + 1,
          existingLastRow + finalRows.length,
          2,
        );

        const requests = buildGoogleSheetsFormattingRequests({
          sheetId,
          headers: headersForFormatting,
          endRowIndex: estimatedEndRow,
          hasBasicFilter,
          insertHeaderRowAtTop: false,
        });

        await callSheets(
          `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}:batchUpdate`,
          'POST',
          { requests },
          true,
        );

        formattingApplied = true;
      } catch (err) {
        formattingError = err instanceof Error ? err.message : String(err);
      }

      return {
        output: {
          updatedRange: actualUpdatedRange,
          updatedRows: inserted,
          insertionMode: cfg.insertionMode,
          verified,
          verifiedRowCount,
          formattingApplied,
          ...(tabAutoCreated ? { tabCreated: true } : {}),
          ...(formattingError ? { formattingError } : {}),
          skippedInSheet,
          skippedInBatch,
          missingKeyCount,
          metrics: {
            fetched: totalFetched,
            processed: totalFetched,
            inserted,
            skipped: skippedCount,
            failed: 0,
          },
        },
        logs: [
          ...(tabAutoCreated
            ? [
                {
                  level: 'info' as const,
                  message: `Created missing sheet tab "${targetSheetNamePre}".`,
                  timestamp: new Date().toISOString(),
                },
              ]
            : []),
          ...(missingKeyCount > 0
            ? [
                {
                  level: 'warn' as const,
                  message: `${missingKeyCount} record(s) had missing/empty dedupe key "${cfg.dedupeKeyField}" and were inserted without dedupe tracking.`,
                  timestamp: new Date().toISOString(),
                },
              ]
            : []),
          {
            level: 'info',
            message: `Wrote ${inserted} row(s) to ${actualUpdatedRange} via ${cfg.insertionMode} (skipped ${skippedCount} duplicate(s), verified=${verified})`,
            timestamp: new Date().toISOString(),
          },
          formattingApplied
            ? {
                level: 'info' as const,
                message: `Applied automatic formatting to "${extractSheetName(range) ?? 'default sheet'}" (header, freeze, column widths, text wrap, filter).`,
                timestamp: new Date().toISOString(),
              }
            : {
                level: 'warn' as const,
                message: `Rows were written (${inserted} row(s) to ${actualUpdatedRange}), but automatic sheet formatting failed: ${formattingError}`,
                timestamp: new Date().toISOString(),
              },
        ],
      };
    }

    case 'google_sheets_update_rows': {
      const cfg = GoogleSheetsUpdateRowsConfigSchema.parse(rawConfig);
      const spreadsheetId = extractSpreadsheetId(resolveTemplateString(cfg.spreadsheetIdOrUrl, scope));
      if (!spreadsheetId) throw new PermanentNodeError('Spreadsheet ID or URL is required.');
      const range = quoteSheetRangeIfNeeded(resolveTemplateString(cfg.range, scope).trim());
      const resolvedValues = resolveExpressionValue(cfg.valuesJson, scope);
      if (resolvedValues === undefined || resolvedValues === null || resolvedValues === '') {
        throw new PermanentNodeError(
          `Google Sheets values expression "${cfg.valuesJson}" resolved to empty/undefined. Check upstream node output.`,
        );
      }
      const parsedValues =
        typeof resolvedValues === 'string' ? (JSON.parse(resolvedValues) as unknown) : resolvedValues;
      const rows = normalizeRowsTo2DArray(parsedValues, cfg.escapeFormulaInjection, cfg.columnOrder);

      const result = await callSheets(
        `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(range)}?valueInputOption=${cfg.valueInputOption}`,
        'PUT',
        { values: rows },
        true,
      );
      return {
        output: {
          updatedRange: result.updatedRange ?? range,
          updatedRows: result.updatedRows ?? rows.length,
          updatedCells: result.updatedCells ?? 0,
        },
        logs: [{ level: 'info', message: `Updated ${String(result.updatedRows ?? rows.length)} rows in Google Sheets`, timestamp: new Date().toISOString() }],
      };
    }

    case 'google_sheets_find_rows': {
      const cfg = GoogleSheetsFindRowsConfigSchema.parse(rawConfig);
      const spreadsheetId = extractSpreadsheetId(resolveTemplateString(cfg.spreadsheetIdOrUrl, scope));
      if (!spreadsheetId) throw new PermanentNodeError('Spreadsheet ID or URL is required.');
      const range = resolveTemplateString(cfg.range, scope).trim();
      const matchValue = resolveTemplateString(cfg.matchValue, scope);
      const data = await callSheets(
        `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(range)}`,
      );
      const rawRows = (Array.isArray(data.values) ? data.values : []) as string[][];
      if (rawRows.length < 2) {
        return { output: { matches: [], count: 0 }, logs: [] };
      }
      const headers = rawRows[0]!.map((h, idx) => String(h || `col_${idx + 1}`));
      const matches = rawRows
        .slice(1)
        .map((r, index) => {
          const obj: Record<string, unknown> = { __rowNumber: index + 2 };
          headers.forEach((h, idx) => {
            obj[h] = r[idx] ?? '';
          });
          return obj;
        })
        .filter((row) => String(row[cfg.matchColumn] ?? '') === matchValue);

      return {
        output: { matches, count: matches.length },
        logs: [{ level: 'info', message: `Found ${matches.length} matching rows in Google Sheets`, timestamp: new Date().toISOString() }],
      };
    }

    case 'google_sheets_create_spreadsheet': {
      const cfg = GoogleSheetsCreateSpreadsheetConfigSchema.parse(rawConfig);
      const title = resolveTemplateString(cfg.title, scope).trim();
      const sheetTitle = resolveTemplateString(cfg.sheetTitle, scope).trim();
      const result = await callSheets(
        'https://sheets.googleapis.com/v4/spreadsheets',
        'POST',
        {
          properties: { title },
          sheets: [{ properties: { title: sheetTitle } }],
        },
        true,
      );
      return {
        output: {
          spreadsheetId: result.spreadsheetId,
          spreadsheetUrl: result.spreadsheetUrl,
          title,
        },
        logs: [{ level: 'info', message: `Created Google Spreadsheet "${title}"`, timestamp: new Date().toISOString() }],
      };
    }

    default:
      throw new PermanentNodeError(`Unsupported Google Sheets node type "${nodeType}".`);
  }
}
