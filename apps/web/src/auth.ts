import NextAuth from 'next-auth';
import Credentials from 'next-auth/providers/credentials';
import Google from 'next-auth/providers/google';
import GitHub from 'next-auth/providers/github';
import { PrismaAdapter } from '@auth/prisma-adapter';
import bcrypt from 'bcryptjs';
import { prisma, WorkspaceRole } from '@flowforge/database';
import { LoginSchema } from '@flowforge/shared';
import { authConfig } from './auth.config';

export const oauthStatus = {
  google: Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET),
  github: Boolean(process.env.GITHUB_CLIENT_ID && process.env.GITHUB_CLIENT_SECRET),
};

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
      });
      if (!user || !user.passwordHash) return null;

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
          clientId: process.env.GOOGLE_CLIENT_ID!,
          clientSecret: process.env.GOOGLE_CLIENT_SECRET!,
        }),
      ]
    : []),
  ...(oauthStatus.github
    ? [
        GitHub({
          clientId: process.env.GITHUB_CLIENT_ID!,
          clientSecret: process.env.GITHUB_CLIENT_SECRET!,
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
  },
});
