import { NextRequest, NextResponse } from 'next/server';
import { BACKEND, setSessionCookies } from '@/lib/serverAuth';
import { clientIpHeaders } from '@/lib/clientIpHeaders';

// { setupToken, code, emailCode } → turns 2FA on and signs in (tokens become httpOnly cookies).
export async function POST(req: NextRequest) {
  const { setupToken, code, emailCode } = (await req.json()) as Record<string, string | undefined>;
  const upstream = await fetch(`${BACKEND}/auth/mfa/enroll/confirm`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...clientIpHeaders(req) },
    body: JSON.stringify({ setupToken, code, emailCode }),
  });

  const data = await upstream.json();
  if (!upstream.ok) return NextResponse.json(data, { status: upstream.status });

  const { accessToken, refreshToken, user } = data.data as { accessToken: string; refreshToken: string; user: object };
  const res = NextResponse.json({ status: 'success', data: { user } });
  setSessionCookies(res, accessToken, refreshToken);
  return res;
}
