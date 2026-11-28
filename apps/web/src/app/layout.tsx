import type { Metadata } from 'next';
import { SessionProvider } from 'next-auth/react';
import { AppProvider } from '@/components/providers/app-provider';
import './globals.css';

export const metadata: Metadata = {
  title: 'FlowForge AI — Automate Anything. Code Nothing.',
  description:
    'Open-source intelligent automation platform with a visual DAG workflow builder, custom execution engine, and schema-validated AI workflow generation.',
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
