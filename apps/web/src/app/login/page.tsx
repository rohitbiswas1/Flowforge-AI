import { getOAuthStatus } from '@/auth';
import { LoginForm } from './login-form';

export const dynamic = 'force-dynamic';

export default function LoginPage() {
  const initialOAuth = getOAuthStatus();
  return <LoginForm initialOAuth={initialOAuth} />;
}
