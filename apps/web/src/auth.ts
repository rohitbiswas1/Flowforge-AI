import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { cookies, headers } from 'next/headers';
import dotenv from 'dotenv';
import NextAuth, { CredentialsSignin } from 'next-auth';
import Credentials from 'next-auth/providers/credentials';
import Google from 'next-auth/providers/google';
import GitHub from 'next-auth/providers/github';
import { PrismaAdapter } from '@auth/prisma-adapter';
import bcrypt from 'bcryptjs';
import { prisma, WorkspaceRole } from '@flowforge/database';
import {
  isTestEmailAddress,
  LoginSchema,
  parsePrimaryLanguage,
  parseUserAgentMetadata,
  SignupAttributionSchema,
  truncateIpAddress,
} from '@flowforge/shared';
import { authConfig } from './auth.config';

function ensureWebEnvLoaded(): void {
  const candidates = [
    path.resolve(process.cwd(), '.env.local'),
    path.resolve(process.cwd(), '.env'),
    path.resolve(process.cwd(), '../../.env.local'),
    path.resolve(process.cwd(), '../../.env'),
  ];

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      dotenv.config({ path: candidate, override: false });
    }
  }
}

export function getOAuthCredentials() {
  ensureWebEnvLoaded();
  return {
    googleClientId: (process.env.GOOGLE_CLIENT_ID || process.env.AUTH_GOOGLE_ID || '').trim(),
    googleClientSecret: (process.env.GOOGLE_CLIENT_SECRET || process.env.AUTH_GOOGLE_SECRET || '').trim(),
    githubClientId: (process.env.GITHUB_CLIENT_ID || process.env.AUTH_GITHUB_ID || '').trim(),
    githubClientSecret: (process.env.GITHUB_CLIENT_SECRET || process.env.AUTH_GITHUB_SECRET || '').trim(),
  };
}

export function getOAuthStatus() {
  const creds = getOAuthCredentials();
  return {
    google: Boolean(creds.googleClientId && creds.googleClientSecret),
    github: Boolean(creds.githubClientId && creds.githubClientSecret),
  };
}

export const oauthStatus = getOAuthStatus();
const oauthCreds = getOAuthCredentials();

class OAuthOnlySignInError extends CredentialsSignin {
  constructor(code: string) {
    super();
    this.code = code;
  }
}

const providers = [
  Credentials({
    name: 'Email and Password',
    credentials: {
      email: { label: 'Email', type: 'email' },
      password: { label: 'Password', type: 'password' },
    },
    async authorize(credentials) {
      const parsed = LoginSchema.safeParse(credentials);
      if (!parsed.success) return null;

      const user = await prisma.user.findUnique({
        where: { email: parsed.data.email },
        include: { accounts: { select: { provider: true } } },
      });
      if (!user) return null;

      if (!user.passwordHash) {
        const linkedProviders = user.accounts.map((a) => a.provider);
        if (linkedProviders.includes('google')) {
          throw new OAuthOnlySignInError('oauth_google');
        }
        if (linkedProviders.includes('github')) {
          throw new OAuthOnlySignInError('oauth_github');
        }
        return null;
      }

      const isValid = await bcrypt.compare(parsed.data.password, user.passwordHash);
      if (!isValid) return null;

      return {
        id: user.id,
        email: user.email,
        name: user.name,
        image: user.image,
      };
    },
  }),
  ...(oauthStatus.google
    ? [
        Google({
          clientId: oauthCreds.googleClientId,
          clientSecret: oauthCreds.googleClientSecret,
        }),
      ]
    : []),
  ...(oauthStatus.github
    ? [
        GitHub({
          clientId: oauthCreds.githubClientId,
          clientSecret: oauthCreds.githubClientSecret,
          // @auth/core bundled under next-auth@5.0.0-beta.25 omits GitHub's RFC 9207 issuer;
          // GitHub returns ?iss=https://github.com/login/oauth on callback, so set it explicitly.
          issuer: 'https://github.com/login/oauth',
        }),
      ]
    : []),
];

export const { handlers, auth, signIn, signOut } = NextAuth({
  ...authConfig,
  adapter: PrismaAdapter(prisma),
  providers,
  events: {
    async createUser({ user }) {
      if (!user.id) return;
      try {
        let attributionData: {
          signupSource?: string;
          signupReferrer?: string;
          signupUtmSource?: string;
          signupUtmMedium?: string;
          signupUtmCampaign?: string;
        } = {};
        try {
          const cookieStore = await cookies();
          const rawAttrib = cookieStore.get('ff_attrib')?.value;
          if (rawAttrib) {
            const parsed = SignupAttributionSchema.safeParse(JSON.parse(decodeURIComponent(rawAttrib)));
            if (parsed.success) {
              attributionData = {
                ...(parsed.data.source ? { signupSource: parsed.data.source } : {}),
                ...(parsed.data.referrer ? { signupReferrer: parsed.data.referrer } : {}),
                ...(parsed.data.utmSource ? { signupUtmSource: parsed.data.utmSource } : {}),
                ...(parsed.data.utmMedium ? { signupUtmMedium: parsed.data.utmMedium } : {}),
                ...(parsed.data.utmCampaign ? { signupUtmCampaign: parsed.data.utmCampaign } : {}),
              };
            }
          }
        } catch {
          // ignore cookie read errors outside request context
        }

        await prisma.user.update({
          where: { id: user.id },
          data: {
            isTestAccount: isTestEmailAddress(user.email),
            ...attributionData,
          },
        });
      } catch (err) {
        console.error('[flowforge-web] failed to update user metadata on create:', err);
      }

      const existing = await prisma.workspaceMember.findFirst({
        where: { userId: user.id },
      });
      if (!existing) {
        const displayName = user.name ?? user.email?.split('@')[0] ?? 'Personal';
        await prisma.workspace.create({
          data: {
            name: `${displayName}'s Workspace`,
            slug: `personal-${user.id.slice(0, 8)}-${Date.now().toString(36)}`,
            isPersonal: true,
            members: {
              create: {
                userId: user.id,
                role: WorkspaceRole.OWNER,
              },
            },
          },
        });
      }
    },
    async signIn({ user, account }) {
      const rawProvider = account?.provider ?? 'email';
      const provider = rawProvider === 'credentials' ? 'email' : rawProvider;
      const now = new Date();
      let resolvedUserId = user.id;
      try {
        if (user.id) {
          await prisma.user.update({
            where: { id: user.id },
            data: {
              lastLoginAt: now,
              lastActiveAt: now,
              loginCount: { increment: 1 },
              lastLoginProvider: provider,
            },
          });
        } else if (user.email) {
          const matched = await prisma.user.findUnique({
            where: { email: user.email.toLowerCase() },
            select: { id: true },
          });
          if (matched) {
            resolvedUserId = matched.id;
            await prisma.user.update({
              where: { id: matched.id },
              data: {
                lastLoginAt: now,
                lastActiveAt: now,
                loginCount: { increment: 1 },
                lastLoginProvider: provider,
              },
            });
          }
        }

        if (resolvedUserId) {
          let ua: string | null = null;
          let rawIp: string | null = null;
          let lang: string | null = null;
          let city: string | null = null;
          let country: string | null = null;
          try {
            const hdrs = await headers();
            ua = hdrs.get('user-agent');
            rawIp = hdrs.get('x-forwarded-for') ?? hdrs.get('x-real-ip');
            lang = hdrs.get('accept-language');
            const rawCity = hdrs.get('x-vercel-ip-city') ?? hdrs.get('cf-ipcity');
            city = rawCity ? decodeURIComponent(rawCity).slice(0, 80) : null;
            country = (hdrs.get('x-vercel-ip-country') ?? hdrs.get('cf-ipcountry'))?.slice(0, 80) ?? null;
          } catch {
            // ignore outside request context
          }
          const parsedUa = parseUserAgentMetadata(ua);
          const secret = process.env.AUTH_SECRET || 'dev_only_fallback_auth_secret_change_in_prod_32chars';
          const normalizedIp = rawIp?.split(',')[0]?.trim().replace(/^::ffff:/, '') ?? '';
          const ipHash = normalizedIp
            ? crypto.createHmac('sha256', secret).update(normalizedIp, 'utf8').digest('hex').slice(0, 16)
            : null;
          await prisma.userActivityEvent.create({
            data: {
              userId: resolvedUserId,
              eventType: 'login',
              provider,
              deviceType: parsedUa.deviceType,
              os: parsedUa.os,
              browser: parsedUa.browser,
              ipHash,
              ipPrefix: truncateIpAddress(rawIp),
              city,
              country,
              language: parsePrimaryLanguage(lang),
            },
          });
        }
      } catch (err) {
        console.error('[flowforge-web] failed to record user login tracking:', err);
      }
    },
  },
});
