import { NextResponse } from 'next/server';
import { PARRAIN_SESSION_COOKIE } from '@/lib/parrain-auth';

export const dynamic = 'force-dynamic';

export async function POST() {
  const response = NextResponse.json({ logged_out: true });
  response.cookies.set(PARRAIN_SESSION_COOKIE, '', {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: 0,
  });
  return response;
}
