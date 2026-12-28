import { NextRequest, NextResponse } from 'next/server';
import { BACKEND, setSessionCookies } from '@/lib/serverAuth';
import { clientIpHeaders } from '@/lib/clientIpHeaders';

// Passes { email, password, mfaCode? } through. Without tokens (2FA code needed, or 2FA not set up
// yet) the backend's answer goes back to the page as-is, so it can show the next step.
export async function POST(req: NextRequest) {
  const body = await req.json();

  const upstream = await fetch(`${BACKEND}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...clientIpHeaders(req) },
    body: JSON.stringify(body),
  });

  const data = await upstream.json();
  if (!upstream.ok) return NextResponse.json(data, { status: upstream.status });

  const { accessToken, refreshToken, user } = data.data as { accessToken: string; refreshToken: string; user: object };
  const res = NextResponse.json({ status: 'success', data: { user } });
  setSessionCookies(res, accessToken, refreshToken);
  return res;
}
