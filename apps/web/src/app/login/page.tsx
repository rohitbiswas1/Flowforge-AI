import type { Metadata } from 'next';
import { getOAuthStatus } from '@/auth';
import { LoginForm } from './login-form';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Log In',
};

export default function LoginPage() {
  const initialOAuth = getOAuthStatus();
  return <LoginForm initialOAuth={initialOAuth} />;
}
