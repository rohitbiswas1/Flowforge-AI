import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

const API_URL = process.env.API_URL || process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000';

/**
 * Unauthenticated health warm-up proxy so public routes (/, /login, /register)
 * can wake a cold API container before the user reaches /dashboard.
 */
export async function GET() {
  try {
    const upstream = await fetch(`${API_URL}/health`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(15_000),
    });

    return NextResponse.json(
      {
        status: upstream.ok ? 'ok' : 'waking',
        apiReady: upstream.ok,
        apiStatus: upstream.status,
      },
      {
        status: upstream.ok ? 200 : 503,
        headers: { 'Cache-Control': 'no-store, no-cache, must-revalidate' },
      },
    );
  } catch {
    return NextResponse.json(
      { status: 'waking', apiReady: false, apiStatus: 503 },
      {
        status: 503,
        headers: { 'Cache-Control': 'no-store, no-cache, must-revalidate' },
      },
    );
  }
}
