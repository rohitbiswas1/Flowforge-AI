import type { Metadata } from 'next';
import { SessionProvider } from 'next-auth/react';
import { AppProvider } from '@/components/providers/app-provider';
import './globals.css';

export const metadata: Metadata = {
  title: {
    default: 'FlowForge AI — Automate Anything. Code Nothing.',
    template: '%s — FlowForge AI',
  },
  description:
    'Visual workflow automation platform with AI workflow generation, automatic error recovery, and private workspace credentials.',
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className="dark" suppressHydrationWarning>
      <body className="min-h-screen antialiased selection:bg-violet-600/30">
        <SessionProvider>
          <AppProvider>{children}</AppProvider>
        </SessionProvider>
      </body>
    </html>
  );
}
