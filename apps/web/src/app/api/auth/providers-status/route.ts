import { NextResponse } from 'next/server';
import { oauthStatus } from '@/auth';

export async function GET() {
  return NextResponse.json({ providers: oauthStatus });
}
