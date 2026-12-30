import type { Metadata } from 'next';
import { getOAuthStatus } from '@/auth';
import { RegisterForm } from './register-form';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Create Account',
};

export default function RegisterPage() {
  const initialOAuth = getOAuthStatus();
  return <RegisterForm initialOAuth={initialOAuth} />;
}
