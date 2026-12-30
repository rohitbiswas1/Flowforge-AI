import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import NextAuth, { CredentialsSignin } from 'next-auth';
import Credentials from 'next-auth/providers/credentials';
import Google from 'next-auth/providers/google';
import GitHub from 'next-auth/providers/github';
import { PrismaAdapter } from '@auth/prisma-adapter';
import bcrypt from 'bcryptjs';
import { prisma, WorkspaceRole } from '@flowforge/database';
import { LoginSchema } from '@flowforge/shared';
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
      try {
        if (user.id) {
          await prisma.user.update({
            where: { id: user.id },
            data: {
              lastLoginAt: now,
              loginCount: { increment: 1 },
              lastLoginProvider: provider,
            },
          });
        } else if (user.email) {
          await prisma.user.updateMany({
            where: { email: user.email.toLowerCase() },
            data: {
              lastLoginAt: now,
              loginCount: { increment: 1 },
              lastLoginProvider: provider,
            },
          });
        }
      } catch (err) {
        console.error('[flowforge-web] failed to record user login tracking:', err);
      }
    },
  },
});
