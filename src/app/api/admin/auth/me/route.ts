import { NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth';
import { handleApiError } from '@/lib/errors';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const admin = await requireAdmin('VIEWER');
    return NextResponse.json({ admin });
  } catch (error) {
    return handleApiError(error);
  }
}
