import { NextRequest, NextResponse } from 'next/server';
import { clientIpHeaders } from '@/lib/clientIpHeaders';

// Server-side proxy so the browser never holds a JWT — mirrors the pattern
// already in use at gobuyme-admin-nextjs/app/api/proxy/[...path]/route.ts.
// Every authenticated call from services/api.ts goes through here; the access
// and refresh tokens live only in httpOnly cookies this route sets and reads.
// Trimmed so a stray space or trailing slash in the env var can't produce `//` paths.
const BACKEND = (process.env.BACKEND_API_URL ?? process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:5000/api/v1').trim().replace(/\/+$/, '');
const ACCESS_TTL = 15 * 60; // 15 minutes — matches JWT_ACCESS_EXPIRES_IN
const REFRESH_TTL = 30 * 24 * 60 * 60;

const cookieOpts = {
  httpOnly: true,
  secure: process.env.NODE_ENV === 'production',
  sameSite: 'lax' as const,
  path: '/',
};

async function callBackend(
  path: string,
  method: string,
  search: string,
  body: string | undefined,
  token: string | undefined,
  locationId?: string | null,
  origin?: string | null,
  ipHeaders: Record<string, string> = {},
) {
  return fetch(`${BACKEND}/${path}${search}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      // So the backend records website sign-ups as channel "web", with the first landing's source.
      'X-Client': 'web',
      ...ipHeaders,
      ...(origin ? { 'X-Signup-Origin': origin.slice(0, 300) } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      // Which of a vendor's locations (main business or branch) this call is for.
      ...(locationId ? { 'X-Vendor-Id': locationId } : {}),
    },
    ...(body !== undefined ? { body } : {}),
    // Never auto-follow redirects: fetch rewrites a redirected POST into a bodyless
    // GET, which turns a misconfigured backend URL (e.g. http:// instead of https://)
    // into a confusing 404 from the wrong route. Surface the 3xx instead.
    redirect: 'manual',
  });
}

// Multiple components can 401 on the same expired access token in the same
// tick (e.g. sidebar + page both fetching on mount). The backend rotates the
// refresh token on every use, so firing /auth/refresh once per 401 desyncs
// the cookie the browser ends up with from what's stored server-side. Cache
// the in-flight refresh per refresh-token value so concurrent 401s share one
// rotation instead of racing each other.
const inFlightRefresh = new Map<string, Promise<{ accessToken: string; refreshToken: string } | null>>();

function refreshTokens(refresh: string, ipHeaders: Record<string, string>) {
  const existing = inFlightRefresh.get(refresh);
  if (existing) return existing;

  const promise = (async () => {
    try {
      const r = await fetch(`${BACKEND}/auth/refresh`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...ipHeaders },
        body: JSON.stringify({ refreshToken: refresh }),
        redirect: 'manual',
      });
      if (!r.ok) return null;
      const refreshed = await r.json() as { data: { accessToken: string; refreshToken: string } };
      return refreshed.data;
    } catch {
      return null;
    }
  })();

  inFlightRefresh.set(refresh, promise);
  promise.finally(() => inFlightRefresh.delete(refresh));
  return promise;
}

async function proxyRequest(req: NextRequest, pathSegments: string[]) {
  const path = pathSegments.join('/');
  const search = req.nextUrl.search;
  const isBodyMethod = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method);
  const body = isBodyMethod ? await req.text() : undefined;

  const token = req.cookies.get('gbm_access')?.value;
  const locationId = req.headers.get('x-vendor-id');
  // First landing of this browser (set by lib/signupOrigin.ts); the backend only reads it when creating an account.
  const origin = req.cookies.get('gbm_origin')?.value ?? null;
  const ipHeaders = clientIpHeaders(req);
  let upstream = await callBackend(path, req.method, search, body, token, locationId, origin, ipHeaders);

  // Access token missing or expired — try a silent refresh once, for any endpoint.
  let refreshedAccess: string | undefined;
  let refreshedRefresh: string | undefined;
  if (upstream.status === 401) {
    const refresh = req.cookies.get('gbm_refresh')?.value;
    if (refresh) {
      const refreshed = await refreshTokens(refresh, ipHeaders);
      if (refreshed) {
        refreshedAccess = refreshed.accessToken;
        refreshedRefresh = refreshed.refreshToken;
        upstream = await callBackend(path, req.method, search, body, refreshedAccess, locationId, origin, ipHeaders);
      }
    }
  }

  if (upstream.status >= 300 && upstream.status < 400) {
    console.error(`[proxy] backend redirected ${req.method} /${path} -> ${upstream.status} ${upstream.headers.get('location')}; check BACKEND_API_URL (scheme/host)`);
  }

  const text = await upstream.text();
  let json: unknown = null;
  try { json = JSON.parse(text); } catch { /* non-JSON upstream response, pass through as text */ }

  // Endpoints that mint fresh tokens (login/register-verify/google/refresh) return
  // them in the JSON body — lift those into httpOnly cookies and strip them from
  // what reaches the browser instead of ever exposing them to client JS.
  let outBody = text;
  let newAccess = refreshedAccess;
  let newRefresh = refreshedRefresh;
  if (json && typeof json === 'object' && 'data' in json) {
    const data = (json as { data?: Record<string, unknown> }).data;
    if (data && typeof data === 'object' && typeof data.accessToken === 'string') {
      newAccess = data.accessToken;
      if (typeof data.refreshToken === 'string') newRefresh = data.refreshToken;
      const { accessToken: _a, refreshToken: _r, ...rest } = data;
      outBody = JSON.stringify({ ...(json as object), data: rest });
    }
  }

  const res = new NextResponse(outBody, {
    status: upstream.status,
    headers: { 'Content-Type': upstream.headers.get('Content-Type') ?? 'application/json' },
  });

  if (newAccess) res.cookies.set('gbm_access', newAccess, { ...cookieOpts, maxAge: ACCESS_TTL });
  if (newRefresh) res.cookies.set('gbm_refresh', newRefresh, { ...cookieOpts, maxAge: REFRESH_TTL });

  return res;
}

export async function GET(req: NextRequest, { params }: { params: Promise<{ path: string[] }> }) {
  return proxyRequest(req, (await params).path);
}
export async function POST(req: NextRequest, { params }: { params: Promise<{ path: string[] }> }) {
  return proxyRequest(req, (await params).path);
}
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ path: string[] }> }) {
  return proxyRequest(req, (await params).path);
}
export async function DELETE(req: NextRequest, { params }: { params: Promise<{ path: string[] }> }) {
  return proxyRequest(req, (await params).path);
}
export async function PUT(req: NextRequest, { params }: { params: Promise<{ path: string[] }> }) {
  return proxyRequest(req, (await params).path);
}
