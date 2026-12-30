import { z } from 'zod';
import dotenv from 'dotenv';

dotenv.config({ path: '../../.env' });
dotenv.config();

const DEV_AUTH_SECRET = 'dev_only_fallback_auth_secret_change_in_prod_32chars';
const DEV_ENCRYPTION_KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

const EnvSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    API_PORT: z.preprocess(
      (v) => v ?? process.env.PORT,
      z.coerce.number().int().positive().default(4000),
    ),
    API_URL: z.string().default('http://localhost:4000'),
    APP_URL: z.string().optional(),
    NEXT_PUBLIC_APP_URL: z.string().optional(),
    AUTH_URL: z.string().optional(),
    CORS_ORIGIN: z.string().default('http://localhost:3002'),
    LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
    DATABASE_URL: z.string().min(1).optional(),
    REDIS_URL: z.string().min(1).optional(),
    AUTH_SECRET: z.string().min(16).default(DEV_AUTH_SECRET),
    ENCRYPTION_KEY: z
      .string()
      .regex(/^[0-9a-fA-F]{64}$/)
      .default(DEV_ENCRYPTION_KEY),
    ALLOW_INSECURE_LOCAL_PROD: z.enum(['true', 'false']).optional(),
    GEMINI_API_KEY: z.string().optional(),
    GEMINI_DEFAULT_API_KEY: z.string().optional(),
    GEMINI_DEFAULT_MODEL: z.string().default('gemini-3.5-flash-lite'),
    AI_REQUEST_TIMEOUT_MS: z.coerce.number().int().min(1000).max(120000).default(60000),
    AI_MAX_OUTPUT_TOKENS: z.coerce.number().int().min(256).max(8192).default(4096),
    GOOGLE_CLIENT_ID: z.string().optional(),
    GOOGLE_CLIENT_SECRET: z.string().optional(),
    GITHUB_CLIENT_ID: z.string().optional(),
    GITHUB_CLIENT_SECRET: z.string().optional(),
    RESEND_API_KEY: z.string().optional(),
    EMAIL_FROM: z.string().optional(),
    ADMIN_API_SECRET: z.string().optional(),
  })
  .superRefine((val, ctx) => {
    if (val.NODE_ENV !== 'production') return;

    if (!val.DATABASE_URL) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['DATABASE_URL'],
        message: 'DATABASE_URL is required in production.',
      });
    }
    if (!val.REDIS_URL) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['REDIS_URL'],
        message: 'REDIS_URL is required in production.',
      });
    }
    if (val.AUTH_SECRET === DEV_AUTH_SECRET || val.AUTH_SECRET.length < 32) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['AUTH_SECRET'],
        message: 'AUTH_SECRET must be a strong >=32-char secret (not the dev fallback) in production.',
      });
    }
    if (val.ENCRYPTION_KEY.toLowerCase() === DEV_ENCRYPTION_KEY) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['ENCRYPTION_KEY'],
        message: 'ENCRYPTION_KEY must not use the default dev key in production.',
      });
    }
    if (val.ALLOW_INSECURE_LOCAL_PROD !== 'true') {
      if (!val.API_URL.startsWith('https://')) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['API_URL'],
          message: 'API_URL must use https:// in production (or set ALLOW_INSECURE_LOCAL_PROD=true for local Docker testing).',
        });
      }
      if (!val.CORS_ORIGIN.startsWith('https://')) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['CORS_ORIGIN'],
          message: 'CORS_ORIGIN must use https:// in production.',
        });
      }
    }
  });

export type AppEnv = z.infer<typeof EnvSchema>;

export function getAppBaseUrl(
  env: Pick<AppEnv, 'APP_URL' | 'NEXT_PUBLIC_APP_URL' | 'AUTH_URL' | 'CORS_ORIGIN'>,
): string {
  const raw =
    env.APP_URL?.trim() ||
    env.NEXT_PUBLIC_APP_URL?.trim() ||
    env.AUTH_URL?.trim() ||
    env.CORS_ORIGIN?.trim() ||
    'http://localhost:3002';
  return raw.replace(/\/+$/, '');
}

export function validateEnv(rawEnv: Record<string, string | undefined>): AppEnv {
  return EnvSchema.parse(rawEnv);
}

export function loadEnv(): AppEnv {
  return validateEnv(process.env);
}
