import { NextResponse } from 'next/server';
import { isSupabasePublicConfigured } from '@/lib/supabase/config';
import { createServerSupabaseClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

export async function POST() {
  if (isSupabasePublicConfigured()) {
    try {
      const supabase = await createServerSupabaseClient();
      await supabase.auth.signOut();
    } catch {
      // ignore signout errors
    }
  }
  return NextResponse.json({ ok: true });
}
