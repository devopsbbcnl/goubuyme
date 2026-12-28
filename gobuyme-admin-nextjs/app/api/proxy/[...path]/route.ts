import { NextRequest, NextResponse } from 'next/server';

import { BACKEND, getOrRefreshToken, setSessionCookies } from '@/lib/serverAuth';
import { clientIpHeaders } from '@/lib/clientIpHeaders';

async function proxyRequest(req: NextRequest, pathSegments: string[]) {
  const tokenResult = await getOrRefreshToken(req);
  if (!tokenResult) return NextResponse.json({ error: 'Unauthenticated' }, { status: 401 });

  const { token, newAccess, newRefresh } = tokenResult;
  const backendPath = pathSegments.join('/');
  const search = req.nextUrl.search;
  const url = `${BACKEND}/${backendPath}${search}`;

  const isBodyMethod = ['POST', 'PUT', 'PATCH'].includes(req.method);
  const body = isBodyMethod ? await req.text() : undefined;

  const upstream = await fetch(url, {
    method: req.method,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      ...clientIpHeaders(req),
    },
    ...(body !== undefined ? { body } : {}),
  });

  const responseData = await upstream.text();
  const res = new NextResponse(responseData, {
    status: upstream.status,
    headers: { 'Content-Type': upstream.headers.get('Content-Type') ?? 'application/json' },
  });

  setSessionCookies(res, newAccess, newRefresh);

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
