import { NextRequest, NextResponse } from 'next/server';
import { BACKEND } from '@/lib/serverAuth';

// { setupToken } → { qrCode, manualKey, email }; also emails the account a confirmation code.
export async function POST(req: NextRequest) {
  const { setupToken } = (await req.json()) as { setupToken?: string };
  const upstream = await fetch(`${BACKEND}/auth/mfa/enroll/start`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ setupToken }),
  });
  return NextResponse.json(await upstream.json(), { status: upstream.status });
}
