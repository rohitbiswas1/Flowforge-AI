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
}

const verifiedModelsCache = new Map<string, number>();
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
  if (lower.includes('timeout') || lower.includes('aborted')) {
    return new ApiError(504, 'GEMINI_TIMEOUT', 'Gemini API request timed out.');
  }
  return new ApiError(502, 'GEMINI_ERROR', 'Failed to generate workflow with Gemini.');
}

export async function verifyGeminiModel(ai: GoogleGenAI, model: string): Promise<void> {
  const cachedAt = verifiedModelsCache.get(model);
  if (cachedAt && Date.now() - cachedAt < MODEL_CACHE_TTL_MS) {
    return;
  }

  try {
    await ai.models.get({ model });
    verifiedModelsCache.set(model, Date.now());
  } catch (err) {
    throw classifyGeminiError(err);
  }
}

export async function generateJsonWithGemini(
  systemInstruction: string,
  userPrompt: string,
  options: GeminiClientOptions,
): Promise<GeminiCallResult> {
  const ai = new GoogleGenAI({ apiKey: options.apiKey });
  const timeoutMs = options.timeoutMs ?? 60000;
  const maxOutputTokens = options.maxOutputTokens ?? 4096;

  if (options.verifyModel !== false) {
    await verifyGeminiModel(ai, options.model);
  }

  let lastError: unknown;
  let useResponseSchema = Boolean(options.responseSchema);
  for (let attempt = 0; attempt <= 2; attempt++) {
    const start = Date.now();
    try {
      const response = await Promise.race([
        ai.models.generateContent({
          model: options.model,
          contents: userPrompt,
          config: {
            systemInstruction,
            temperature: 0.2,
            maxOutputTokens,
            responseMimeType: 'application/json',
            ...(useResponseSchema && options.responseSchema
              ? { responseSchema: options.responseSchema }
              : {}),
          },
        }),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error('Gemini request timeout')), timeoutMs),
        ),
      ]);

      const finishReason = response.candidates?.[0]?.finishReason ?? null;
      if (finishReason === 'MAX_TOKENS') {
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
        model: options.model,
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
      lastError = err;
      const errMsg = ((err as Error)?.message ?? '').toLowerCase();
      if (
        useResponseSchema &&
        (errMsg.includes('responseschema') || errMsg.includes('response_schema'))
      ) {
        useResponseSchema = false;
        continue;
      }
      const classified = classifyGeminiError(err);
      const isTransient =
        classified.code !== 'GEMINI_OUTPUT_TRUNCATED' &&
        (classified.statusCode === 429 || classified.statusCode === 502 || classified.statusCode === 503);
      if (!isTransient || attempt === 2) {
        throw classified;
      }
      await new Promise((r) => setTimeout(r, 400 * 2 ** attempt));
    }
  }

  throw classifyGeminiError(lastError);
}
