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

export function extractSpreadsheetId(idOrUrl: string): string {
  const trimmed = idOrUrl.trim();
  const match = trimmed.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
  if (match?.[1]) return match[1];
  return trimmed;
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
  let unwrapped = rawValues;
  if (!Array.isArray(unwrapped) && unwrapped && typeof unwrapped === 'object') {
    const rec = unwrapped as Record<string, unknown>;
    if (Array.isArray(rec.values)) unwrapped = rec.values;
    else if (Array.isArray(rec.rows)) unwrapped = rec.rows;
    else if (Array.isArray(rec.records)) unwrapped = rec.records;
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
      const val = obj[k];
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
      const range = resolveTemplateString(cfg.range, scope).trim();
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

      const explicitCols = cfg.columnOrder
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);

      // Persistent + live-sheet duplicate prevention
      if (cfg.dedupeKeyField.trim() && Array.isArray(unwrappedItems)) {
        const keyField = cfg.dedupeKeyField.trim();
        const existingKeys = new Set<string>();
        let liveSheetReadSucceeded = false;

        try {
          const existingData = await callSheets(
            `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(range)}?valueRenderOption=FORMATTED_VALUE`,
          );
          const existingRows = (Array.isArray(existingData.values) ? existingData.values : []) as unknown[][];
          cachedSheetRows = existingRows;
          liveSheetReadSucceeded = true;

          // Determine if row 0 is a header row and locate the dedupe key column index
          const firstRow = existingRows[0] ?? [];
          const firstRowStrs = firstRow.map((c) => String(c ?? '').trim());
          const headerColIdx = firstRowStrs.findIndex(
            (h) => h.toLowerCase() === keyField.toLowerCase(),
          );
          const configuredColIdx = explicitCols.findIndex(
            (c) => c.toLowerCase() === keyField.toLowerCase(),
          );
          const hasHeaderRow =
            existingRows.length > 0 &&
            (headerColIdx >= 0 ||
              (explicitCols.length > 0 &&
                explicitCols.some((c, i) => (firstRowStrs[i] ?? '').toLowerCase() === c.toLowerCase())));
          const keyColIdx = headerColIdx >= 0 ? headerColIdx : configuredColIdx;

          const dataRows = hasHeaderRow ? existingRows.slice(1) : existingRows;
          let nonEmptyDataRowCount = 0;
          for (const row of dataRows) {
            if (!Array.isArray(row)) continue;
            // Ignore completely empty formatted rows
            const hasAnyValue = row.some(
              (cell) => cell !== undefined && cell !== null && String(cell).trim() !== '',
            );
            if (!hasAnyValue) continue;

            if (keyColIdx >= 0) {
              const cellVal = String(row[keyColIdx] ?? '').trim();
              if (cellVal) {
                nonEmptyDataRowCount++;
                existingKeys.add(cellVal);
              }
            } else {
              nonEmptyDataRowCount++;
              for (const cell of row) {
                const s = String(cell ?? '').trim();
                if (s) existingKeys.add(s);
              }
            }
          }

          // Reconcile DB deduplication records with fresh live sheet state:
          // - If sheet has 0 data rows (cleared), purge all stale DB records for this tab.
          // - If dedupeKeyField is a visible sheet column (keyColIdx >= 0), prune keys no longer in the sheet.
          // - If dedupeKeyField is an external/hidden key (e.g. "sha") and sheet has data rows, merge DB keys.
          if (isUuidWorkspace) {
            if (nonEmptyDataRowCount === 0) {
              await prisma.deduplicationRecord.deleteMany({
                where: { workspaceId: context.workspaceId, scopeKey },
              });
            } else if (keyColIdx >= 0) {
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
                    ? String((item as Record<string, unknown>)[keyField] ?? '').trim()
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
        } catch {
          // Live sheet read failed transiently; fall back to persistent DB dedupe
          if (isUuidWorkspace) {
            const candidateKeys = unwrappedItems
              .map((item) =>
                item && typeof item === 'object'
                  ? String((item as Record<string, unknown>)[keyField] ?? '').trim()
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

        const seenInBatch = new Set<string>();
        const filtered: Array<Record<string, unknown>> = [];
        for (const item of unwrappedItems as Array<Record<string, unknown>>) {
          const keyVal = item && typeof item === 'object' ? String(item[keyField] ?? '').trim() : '';
          if (!keyVal) {
            missingKeyCount++;
            filtered.push(item);
            continue;
          }
          if (existingKeys.has(keyVal)) {
            skippedCount++;
            skippedInSheet++;
            continue;
          }
          if (seenInBatch.has(keyVal)) {
            skippedCount++;
            skippedInBatch++;
            continue;
          }
          seenInBatch.add(keyVal);
          newUniqueKeys.push(keyVal);
          filtered.push(item);
        }
        itemsToWrite = filtered;
        void liveSheetReadSucceeded;
      }

      const rows = normalizeRowsTo2DArray(
        itemsToWrite,
        cfg.escapeFormulaInjection,
        cfg.columnOrder,
      );

      if (rows.length === 0) {
        if (totalFetched > 0 && skippedCount === 0) {
          throw new PermanentNodeError(
            `Google Sheets write aborted: ${totalFetched} input record(s) produced 0 writable rows.`,
          );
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

      if (cachedSheetRows === null && (cfg.includeHeaders || cfg.insertionMode === 'first_empty_row')) {
        try {
          const sheetCheck = await callSheets(
            `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(range)}`,
          );
          cachedSheetRows = (Array.isArray(sheetCheck.values) ? sheetCheck.values : []) as unknown[][];
        } catch {
          cachedSheetRows = [];
        }
      }

      let finalRows = rows;
      if (cfg.includeHeaders && explicitCols.length > 0) {
        const nonEmptyHeaderCheck = findLastNonEmptyRow(cachedSheetRows ?? []);
        if (nonEmptyHeaderCheck === 0) {
          finalRows = [explicitCols, ...rows];
        }
      }

      const effectiveInputOption = cfg.valueInputOption === 'USER_ENTERED' ? 'RAW' : cfg.valueInputOption;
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

      return {
        output: {
          updatedRange: actualUpdatedRange,
          updatedRows: inserted,
          insertionMode: cfg.insertionMode,
          verified,
          verifiedRowCount,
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
        ],
      };
    }

    case 'google_sheets_update_rows': {
      const cfg = GoogleSheetsUpdateRowsConfigSchema.parse(rawConfig);
      const spreadsheetId = extractSpreadsheetId(resolveTemplateString(cfg.spreadsheetIdOrUrl, scope));
      if (!spreadsheetId) throw new PermanentNodeError('Spreadsheet ID or URL is required.');
      const range = resolveTemplateString(cfg.range, scope).trim();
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
