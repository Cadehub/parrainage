import { NextRequest, NextResponse } from 'next/server';
import { getCurrentAdmin } from '@/lib/auth';
import { handleApiError } from '@/lib/errors';
import { processWhatsappQueueBatch } from '@/lib/whatsapp-campaigns';

export const dynamic = 'force-dynamic';

/**
 * Point d'entrée pour le worker périodique (cron serveur toutes les minutes)
 * ou déclenchement manuel par un administrateur connecté.
 */
export async function POST(request: NextRequest) {
  try {
    const cronSecret = process.env.WHATSAPP_WORKER_CRON_SECRET?.trim();
    const authHeader = request.headers.get('authorization')?.replace(/^Bearer\s+/i, '').trim();

    const authorizedBySecret = Boolean(cronSecret && authHeader && authHeader === cronSecret);
    if (!authorizedBySecret) {
      const admin = await getCurrentAdmin();
      if (!admin) {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
      }
    }

    const result = await processWhatsappQueueBatch({ maxItems: 1 });
    return NextResponse.json({ result });
  } catch (error) {
    return handleApiError(error);
  }
}
