import { NextResponse } from 'next/server';
import { getOAuthStatus } from '@/auth';

export const dynamic = 'force-dynamic';

export async function GET() {
  return NextResponse.json(
    { providers: getOAuthStatus() },
    {
      headers: {
        'Cache-Control': 'no-store, must-revalidate',
      },
    },
  );
}
