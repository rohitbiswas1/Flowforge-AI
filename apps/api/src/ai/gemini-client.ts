import crypto from 'node:crypto';
import { GoogleGenAI, type Schema } from '@google/genai';
import { ApiError } from '../middleware/error.js';

export interface GeminiUsage {
  promptTokenCount?: number;
  candidatesTokenCount?: number;
  totalTokenCount?: number;
}

export interface GeminiCallResult {
  text: string;
  model: string;
  latencyMs: number;
  usage: GeminiUsage | null;
  finishReason?: string | null;
}

export interface GeminiClientOptions {
  apiKey: string;
  model: string;
  timeoutMs?: number;
  maxOutputTokens?: number;
  verifyModel?: boolean;
  responseSchema?: Schema;
  fallbackModels?: string[];
  baseBackoffMs?: number;
}

export const FALLBACK_GEMINI_MODELS = [
  'gemini-2.5-flash',
  'gemini-2.5-flash-lite',
  'gemini-2.5-pro',
  'gemini-2.0-flash',
];

const EXCLUDED_MODEL_PATTERN =
  /image|imagen|veo|embedding|aqa|tts|audio|live|transcribe|computer-use|robotics|deep-research|learnlm|lyria|gemma|nano|banana|omni|helium|carbon|hydrogen|neon|argon|preview|exp|experimental|customtools|latest$/i;

const ALLOWED_TEXT_JSON_GEMINI_MODEL_PATTERN =
  /^gemini-(?:2\.0|2\.5|3\.0|3\.5)-(?:flash|flash-lite|pro)(?:-\d{3})?$/i;

export function isTextCapableGeminiModel(rawName: string): boolean {
  const shortName = rawName.replace(/^models\//, '').trim();
  if (!shortName.startsWith('gemini-')) return false;
  if (EXCLUDED_MODEL_PATTERN.test(shortName)) return false;
  return ALLOWED_TEXT_JSON_GEMINI_MODEL_PATTERN.test(shortName);
}

const verifiedModelsCache = new Map<string, number>();
const availableModelsCache = new Map<string, { models: string[]; cachedAt: number }>();
const MODEL_CACHE_TTL_MS = 10 * 60 * 1000;

export function classifyGeminiError(err: unknown): ApiError {
  if (err instanceof ApiError) return err;
  const msg = (err as Error)?.message ?? 'Gemini API request failed.';
  const lower = msg.toLowerCase();

  if (lower.includes('api_key_invalid') || lower.includes('api key not valid') || lower.includes('401') || lower.includes('403')) {
    return new ApiError(401, 'GEMINI_INVALID_KEY', 'The configured Gemini API key is invalid or unauthorized.');
  }
  if (lower.includes('429') || lower.includes('quota') || lower.includes('resource_exhausted') || lower.includes('rate limit')) {
    return new ApiError(429, 'GEMINI_QUOTA_EXCEEDED', 'Gemini API quota or rate limit exceeded. Please try again shortly.');
  }
  if (lower.includes('503') || lower.includes('unavailable') || lower.includes('high demand') || lower.includes('overloaded')) {
    return new ApiError(503, 'GEMINI_OVERLOADED', 'The selected Gemini model is currently experiencing high demand. Please retry shortly.');
  }
  if (lower.includes('404') || lower.includes('not found') || lower.includes('not supported') || lower.includes('no longer available')) {
    return new ApiError(400, 'GEMINI_MODEL_UNAVAILABLE', 'Selected Gemini model is unavailable or unsupported.');
  }
  if (
    lower.includes('timeout') ||
    lower.includes('aborted') ||
    lower.includes('etimedout') ||
    lower.includes('econnreset') ||
    lower.includes('fetch failed') ||
    lower.includes('network')
  ) {
    return new ApiError(504, 'GEMINI_TIMEOUT', 'Gemini API request timed out.');
  }
  return new ApiError(502, 'GEMINI_ERROR', 'Failed to generate workflow with Gemini.');
}

function isTransientOrFallbackEligible(classified: ApiError): boolean {
  if (
    classified.code === 'GEMINI_INVALID_KEY' ||
    classified.code === 'GEMINI_OUTPUT_TRUNCATED' ||
    classified.code === 'GEMINI_RESPONSE_BLOCKED'
  ) {
    return false;
  }
  return (
    classified.statusCode === 429 ||
    classified.statusCode === 502 ||
    classified.statusCode === 503 ||
    classified.statusCode === 504 ||
    classified.code === 'GEMINI_MODEL_UNAVAILABLE'
  );
}

export async function verifyGeminiModel(ai: GoogleGenAI, model: string): Promise<void> {
  const cacheKey = model;
  const cachedAt = verifiedModelsCache.get(cacheKey);
  if (cachedAt && Date.now() - cachedAt < MODEL_CACHE_TTL_MS) {
    return;
  }

  try {
    await ai.models.get({ model });
    verifiedModelsCache.set(cacheKey, Date.now());
  } catch (err) {
    throw classifyGeminiError(err);
  }
}

export async function listAvailableGeminiModels(
  apiKey: string,
  customAi?: {
    models?: {
      list?: () => AsyncIterable<{ name?: string; supportedActions?: string[]; supportedGenerationMethods?: string[] }>;
    };
  },
): Promise<string[]> {
  const keyHash = crypto.createHash('sha256').update(apiKey).digest('hex').slice(0, 16);
  const cached = availableModelsCache.get(keyHash);
  if (cached && Date.now() - cached.cachedAt < MODEL_CACHE_TTL_MS) {
    return cached.models;
  }

  const usable: string[] = [];
  if (customAi?.models?.list) {
    const pager = await customAi.models.list();
    for await (const m of pager) {
      const rawName = m.name ?? '';
      const shortName = rawName.replace(/^models\//, '');
      if (!isTextCapableGeminiModel(shortName)) continue;
      const actions = m.supportedActions ?? m.supportedGenerationMethods ?? [];
      if (actions.length > 0 && !actions.includes('generateContent')) continue;
      usable.push(shortName);
    }
  } else {
    const res = await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=100', {
      headers: { 'x-goog-api-key': apiKey },
      signal: AbortSignal.timeout(2500),
    });
    if (res.ok) {
      const body = (await res.json()) as {
        models?: Array<{ name?: string; supportedGenerationMethods?: string[] }>;
      };
      for (const m of body.models ?? []) {
        const rawName = m.name ?? '';
        const shortName = rawName.replace(/^models\//, '');
        if (!isTextCapableGeminiModel(shortName)) continue;
        const methods = m.supportedGenerationMethods ?? [];
        if (methods.length > 0 && !methods.includes('generateContent')) continue;
        usable.push(shortName);
      }
    }
  }

  const deduped = Array.from(new Set(usable));
  if (deduped.length > 0) {
    availableModelsCache.set(keyHash, { models: deduped, cachedAt: Date.now() });
  }
  return deduped;
}

export interface GeminiTextCallOptions extends GeminiClientOptions {
  contents: string;
  systemInstruction?: string;
  temperature?: number;
  responseMimeType?: string;
  throwOnMaxTokens?: boolean;
  customAi?: Pick<GoogleGenAI, 'models'>;
}

export async function callGeminiWithRetryAndFallback(
  options: GeminiTextCallOptions,
): Promise<GeminiCallResult> {
  const ai = options.customAi ?? new GoogleGenAI({ apiKey: options.apiKey });
  const timeoutMs = options.timeoutMs ?? 60000;
  const maxOutputTokens = options.maxOutputTokens ?? 4096;
  const baseBackoffMs = options.baseBackoffMs ?? 400;
  const totalBudgetMs = options.timeoutMs && options.timeoutMs < 5000 ? 15000 : 42000;
  const overallDeadline = Date.now() + totalBudgetMs;

  const fallbackPool = options.fallbackModels ?? FALLBACK_GEMINI_MODELS;
  const candidateModels = Array.from(
    new Set([options.model, ...fallbackPool.filter((m) => m && m !== options.model)]),
  );

  let lastClassified: ApiError | null = null;
  let useResponseSchema = Boolean(options.responseSchema);

  for (const candidateModel of candidateModels) {
    if (Date.now() >= overallDeadline) break;

    if (options.verifyModel !== false) {
      try {
        await verifyGeminiModel(ai as GoogleGenAI, candidateModel);
      } catch (err) {
        const classified = classifyGeminiError(err);
        lastClassified = classified;
        if (classified.code === 'GEMINI_INVALID_KEY') throw classified;
        // Skip unavailable model and try next fallback model
        continue;
      }
    }

    // Retry transient errors up to 3 times (4 total attempts per model)
    for (let attempt = 0; attempt <= 3; attempt++) {
      const remainingMs = overallDeadline - Date.now();
      if (remainingMs <= 0) break;
      const attemptTimeoutMs = Math.min(timeoutMs, Math.max(remainingMs, 1000), 22000);
      const start = Date.now();
      try {
        const response = await Promise.race([
          ai.models.generateContent({
            model: candidateModel,
            contents: options.contents,
            config: {
              ...(options.systemInstruction ? { systemInstruction: options.systemInstruction } : {}),
              temperature: options.temperature ?? 0.2,
              maxOutputTokens,
              ...(options.responseMimeType ? { responseMimeType: options.responseMimeType } : {}),
              ...(useResponseSchema && options.responseSchema
                ? { responseSchema: options.responseSchema }
                : {}),
            },
          }),
          new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error('Gemini request timeout')), attemptTimeoutMs),
          ),
        ]);

        const finishReason = response.candidates?.[0]?.finishReason ?? null;
        if (finishReason === 'MAX_TOKENS' && options.throwOnMaxTokens !== false) {
          throw new ApiError(
            422,
            'GEMINI_OUTPUT_TRUNCATED',
            'AI response was truncated because it exceeded the output token limit (finishReason: MAX_TOKENS). For bulk datasets, use the native Data Generator node with a compact field schema instead of embedding literal records.',
          );
        }
        if (
          finishReason === 'SAFETY' ||
          finishReason === 'RECITATION' ||
          finishReason === 'PROHIBITED_CONTENT' ||
          finishReason === 'BLOCKLIST'
        ) {
          throw new ApiError(
            400,
            'GEMINI_RESPONSE_BLOCKED',
            `AI response was blocked (finishReason: ${finishReason}). Please simplify or rephrase your prompt.`,
          );
        }

        const text = response.text ?? '';
        if (!text.trim()) {
          throw new ApiError(502, 'GEMINI_EMPTY_RESPONSE', 'Gemini returned an empty response.');
        }

        return {
          text,
          model: candidateModel,
          latencyMs: Date.now() - start,
          finishReason,
          usage: response.usageMetadata
            ? {
                promptTokenCount: response.usageMetadata.promptTokenCount,
                candidatesTokenCount: response.usageMetadata.candidatesTokenCount,
                totalTokenCount: response.usageMetadata.totalTokenCount,
              }
            : null,
        };
      } catch (err) {
        const errMsg = ((err as Error)?.message ?? '').toLowerCase();
        if (
          useResponseSchema &&
          (errMsg.includes('responseschema') || errMsg.includes('response_schema'))
        ) {
          useResponseSchema = false;
          continue;
        }
        const classified = classifyGeminiError(err);
        lastClassified = classified;

        if (!isTransientOrFallbackEligible(classified)) {
          throw classified;
        }
        // If this model itself is 404/unavailable, break immediately to try next fallback model
        if (classified.code === 'GEMINI_MODEL_UNAVAILABLE') {
          break;
        }
        // Transient error: retry up to 3 times with exponential backoff
        if (attempt < 3) {
          await new Promise((r) => setTimeout(r, baseBackoffMs * 2 ** attempt));
        }
      }
    }
  }

  throw lastClassified ?? new ApiError(503, 'GEMINI_OVERLOADED', 'All Gemini models are currently unavailable.');
}

export async function generateJsonWithGemini(
  systemInstruction: string,
  userPrompt: string,
  options: GeminiClientOptions,
): Promise<GeminiCallResult> {
  return callGeminiWithRetryAndFallback({
    ...options,
    systemInstruction,
    contents: userPrompt,
    temperature: 0.2,
    responseMimeType: 'application/json',
    throwOnMaxTokens: true,
  });
}
