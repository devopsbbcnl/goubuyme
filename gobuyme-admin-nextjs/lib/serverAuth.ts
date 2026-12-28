import { NextRequest, NextResponse } from 'next/server';
import { clientIpHeaders } from '@/lib/clientIpHeaders';

export const BACKEND = process.env.BACKEND_API_URL ?? 'http://localhost:5000/api/v1';
const ACCESS_TTL = 15 * 60;
const REFRESH_TTL = 30 * 24 * 60 * 60;

export async function getOrRefreshToken(req: NextRequest): Promise<{ token: string; newAccess?: string; newRefresh?: string } | null> {
  const access = req.cookies.get('admin_token')?.value;
  if (access) return { token: access };

  const refresh = req.cookies.get('admin_refresh')?.value;
  if (!refresh) return null;

  const refreshRes = await fetch(`${BACKEND}/auth/refresh`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...clientIpHeaders(req) },
    body: JSON.stringify({ refreshToken: refresh }),
  });

  if (!refreshRes.ok) return null;

  const { data } = await refreshRes.json() as { data: { accessToken: string; refreshToken: string } };
  return { token: data.accessToken, newAccess: data.accessToken, newRefresh: data.refreshToken };
}

/** Writes freshly refreshed tokens back as the httpOnly session cookies. */
export function setSessionCookies(res: NextResponse, newAccess?: string, newRefresh?: string) {
  const cookieOpts = {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax' as const,
    path: '/',
  };
  if (newAccess) res.cookies.set('admin_token', newAccess, { ...cookieOpts, maxAge: ACCESS_TTL });
  if (newRefresh) res.cookies.set('admin_refresh', newRefresh, { ...cookieOpts, maxAge: REFRESH_TTL });
}
