import { NextRequest, NextResponse } from 'next/server';
import { SignJWT } from 'jose';
import { auth } from '@/auth';

export const maxDuration = 60;

export const dynamic = 'force-dynamic';

const API_URL = process.env.API_URL || process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000';

async function mintApiToken(userId: string, email?: string | null): Promise<string> {
  const secret = process.env.AUTH_SECRET || 'dev_only_fallback_auth_secret_change_in_prod_32chars';
  const secretKey = new TextEncoder().encode(secret);
  return new SignJWT({ email: email ?? '' })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(userId)
    .setIssuedAt()
    .setExpirationTime('2m')
    .sign(secretKey);
}

async function proxyRequest(
  req: NextRequest,
  context: { params: Promise<{ path: string[] }> },
) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json(
      { error: { code: 'UNAUTHORIZED', message: 'Authentication required.' } },
      { status: 401 },
    );
  }

  const { path } = await context.params;
  const joinedPath = path.join('/');
  const targetUrl = new URL(`${API_URL}/api/v1/${joinedPath}`);
  req.nextUrl.searchParams.forEach((value, key) => {
    targetUrl.searchParams.append(key, value);
  });

  const token = await mintApiToken(session.user.id, session.user.email);
  const headers = new Headers();
  headers.set('Authorization', `Bearer ${token}`);

  const contentType = req.headers.get('content-type');
  if (contentType) {
    headers.set('Content-Type', contentType);
  }

  const hasBody = req.method !== 'GET' && req.method !== 'HEAD';
  const body = hasBody ? await req.text() : undefined;
  const isLongRunning =
    joinedPath.includes('/ai/') ||
    joinedPath.includes('/doctor/') ||
    joinedPath.includes('/stream');
  // Render free tier cold-starts can take 30-60s; the proxy must outwait
  // them or every first request after idle fails with a workspace error.
  const timeoutMs = joinedPath.includes('/stream') ? 120_000 : 55_000;

  try {
    const upstream = await fetch(targetUrl.toString(), {
      method: req.method,
      headers,
      body,
      cache: 'no-store',
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (upstream.status === 204) {
      return new NextResponse(null, { status: 204 });
    }

    const upstreamContentType = upstream.headers.get('content-type') || 'application/json';
    if (upstreamContentType.includes('text/event-stream') && upstream.body) {
      return new NextResponse(upstream.body, {
        status: upstream.status,
        headers: {
          'Content-Type': 'text/event-stream',
          'Cache-Control': 'no-cache, no-transform',
          Connection: 'keep-alive',
          'X-Accel-Buffering': 'no',
        },
      });
    }

    const text = await upstream.text();
    return new NextResponse(text, {
      status: upstream.status,
      headers: {
        'Content-Type': upstreamContentType,
        'Cache-Control': 'no-store, no-cache, must-revalidate',
      },
    });
  } catch (err) {
    const msg = (err as Error)?.name === 'TimeoutError' || (err as Error)?.name === 'AbortError'
      ? 'The backend service took too long to respond. Please retry in a moment.'
      : 'Unable to reach the FlowForge API service. Please try again shortly.';
    return NextResponse.json(
      {
        error: {
          code: (err as Error)?.name === 'TimeoutError' ? 'UPSTREAM_TIMEOUT' : 'SERVICE_UNAVAILABLE',
          message: msg,
        },
      },
      { status: (err as Error)?.name === 'TimeoutError' ? 504 : 503 },
    );
  }
}

export const GET = proxyRequest;
export const POST = proxyRequest;
export const PATCH = proxyRequest;
export const PUT = proxyRequest;
export const DELETE = proxyRequest;
