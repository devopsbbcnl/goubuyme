import { NextRequest, NextResponse } from 'next/server';
import { BACKEND, getOrRefreshToken, setSessionCookies } from '@/lib/serverAuth';
import { clientIpHeaders } from '@/lib/clientIpHeaders';

// Runs several read-only (GET) backend calls in one function invocation. The layout polls
// many endpoints every minute; sending them as one request keeps Netlify function usage low.
const MAX_PATHS = 16;

export async function POST(req: NextRequest) {
  const tokenResult = await getOrRefreshToken(req);
  if (!tokenResult) return NextResponse.json({ error: 'Unauthenticated' }, { status: 401 });
  const { token, newAccess, newRefresh } = tokenResult;

  const payload = await req.json().catch(() => null) as { paths?: unknown } | null;
  const paths = Array.isArray(payload?.paths) ? payload.paths : null;
  if (!paths || paths.length === 0 || paths.length > MAX_PATHS
    || !paths.every((p): p is string => typeof p === 'string' && p.startsWith('/') && !p.startsWith('//') && !p.includes('..') && !p.includes('://'))) {
    return NextResponse.json({ error: 'Invalid paths' }, { status: 400 });
  }

  const results = await Promise.all((paths as string[]).map(async (p) => {
    try {
      const upstream = await fetch(`${BACKEND}${p}`, { headers: { Authorization: `Bearer ${token}`, ...clientIpHeaders(req) } });
      const data = await upstream.json().catch(() => null);
      return { status: upstream.status, data };
    } catch {
      return { status: 502, data: null };
    }
  }));

  const res = NextResponse.json({ results });
  setSessionCookies(res, newAccess, newRefresh);
  return res;
}
