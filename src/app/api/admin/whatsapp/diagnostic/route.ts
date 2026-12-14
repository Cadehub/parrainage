import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAdmin } from '@/lib/auth';
import { AppError, handleApiError } from '@/lib/errors';
import {
  checkGowaConnection,
  getGowaServerConfig,
  logWhatsappActivity,
  requestGowaPairingCode,
  requestGowaQrLogin,
  sendGowaInteractiveButtons,
  sendGowaInteractiveUrl,
  sendGowaText,
} from '@/lib/gowa';
import { normalizePhoneToE164 } from '@/lib/phone-e164';
import { createServiceSupabaseClient } from '@/lib/supabase/admin';
import { buildGeneralAnnouncementContent } from '@/lib/whatsapp-templates';

export const dynamic = 'force-dynamic';

const postSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('check') }),
  z.object({ action: z.literal('qr_login') }),
  z.object({
    action: z.literal('pair_code'),
    phone: z.string().trim().min(6).max(40),
  }),
  z.object({
    action: z.literal('save_settings'),
    test_phone: z.string().trim().max(40).nullable().optional(),
    send_interval_ms: z.number().int().min(500).max(60000).optional(),
    error_pause_threshold: z.number().int().min(1).max(100).optional(),
  }),
  z.object({
    action: z.literal('test_text'),
    phone: z.string().trim().min(6).max(40).optional(),
  }),
  z.object({
    action: z.literal('test_interactive'),
    phone: z.string().trim().min(6).max(40).optional(),
  }),
  z.object({
    action: z.literal('test_general_announcement'),
    phone: z.string().trim().min(6).max(40).optional(),
    language: z.enum(['FR', 'EN']).default('FR'),
    custom_body: z.string().trim().max(2500).nullable().optional(),
    custom_button_why: z.string().trim().max(25).nullable().optional(),
    custom_button_how: z.string().trim().max(25).nullable().optional(),
  }),
]);

export async function GET() {
  try {
    await requireAdmin('VIEWER');
    const supabase = createServiceSupabaseClient();
    const cfg = getGowaServerConfig();

    const { data: initialSettings } = await supabase
      .from('whatsapp_settings')
      .select('*')
      .eq('id', 1)
      .maybeSingle();

    const lastChecked = initialSettings?.last_checked_at
      ? new Date(initialSettings.last_checked_at).getTime()
      : 0;
    if (cfg.configured && (!lastChecked || Date.now() - lastChecked > 60_000)) {
      await checkGowaConnection();
    }

    const { data: settings } = await supabase
      .from('whatsapp_settings')
      .select('*')
      .eq('id', 1)
      .maybeSingle();

    return NextResponse.json({
      env_status: {
        configured: cfg.configured,
        has_credentials: Boolean(cfg.username && cfg.password),
        has_device_id: Boolean(cfg.deviceId),
        device_id: cfg.deviceId,
        has_webhook_secret: Boolean(cfg.webhookSecret),
        bot_number: cfg.botNumber,
      },
      settings,
    });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const admin = await requireAdmin('ADMIN');
    const body = await request.json();
    const parsed = postSchema.parse(body);
    const supabase = createServiceSupabaseClient();

    if (parsed.action === 'check') {
      const diag = await checkGowaConnection();
      await logWhatsappActivity({
        actorType: 'ADMIN',
        actorId: admin.id,
        action: 'GOWA_DIAGNOSTIC_CHECK',
        result: diag.reachable ? 'SUCCESS' : 'FAILED',
        errorReason: diag.error,
        metadata: { deviceStatus: diag.deviceStatus, version: diag.version },
      });
      return NextResponse.json({ diagnostic: diag });
    }

    if (parsed.action === 'qr_login') {
      const qr = await requestGowaQrLogin();
      await logWhatsappActivity({
        actorType: 'ADMIN',
        actorId: admin.id,
        action: 'GOWA_QR_LOGIN_REQUESTED',
        result: qr.ok ? 'SUCCESS' : 'FAILED',
        errorReason: qr.error,
      });
      if (!qr.ok || !qr.qrDataUrl) {
        throw new AppError(qr.error || 'Impossible de générer le QR code GOWA.', 502, 'GOWA_QR_FAILED');
      }
      return NextResponse.json({ qr_data_url: qr.qrDataUrl, qr_duration: qr.qrDuration });
    }

    if (parsed.action === 'pair_code') {
      const norm = normalizePhoneToE164(parsed.phone);
      if (norm.status !== 'VALID' || !norm.e164) {
        throw new AppError('Numéro WhatsApp invalide (ex: +237692265718).', 400, 'INVALID_PHONE');
      }
      const pair = await requestGowaPairingCode(norm.e164);
      await logWhatsappActivity({
        actorType: 'ADMIN',
        actorId: admin.id,
        action: 'GOWA_PAIR_CODE_REQUESTED',
        targetType: 'phone',
        targetId: norm.e164,
        result: pair.ok ? 'SUCCESS' : 'FAILED',
        errorReason: pair.error,
      });
      if (!pair.ok || !pair.pairCode) {
        throw new AppError(pair.error || 'Impossible de générer le code de jumelage.', 502, 'GOWA_PAIR_FAILED');
      }
      return NextResponse.json({ pair_code: pair.pairCode });
    }

    if (parsed.action === 'save_settings') {
      let testPhoneE164: string | null | undefined = undefined;
      if (parsed.test_phone !== undefined) {
        if (!parsed.test_phone) {
          testPhoneE164 = null;
        } else {
          const norm = normalizePhoneToE164(parsed.test_phone);
          if (norm.status !== 'VALID' || !norm.e164) {
            throw new AppError('Numéro de test invalide (format E.164 attendu).', 400, 'INVALID_PHONE');
          }
          testPhoneE164 = norm.e164;
        }
      }

      const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
      if (testPhoneE164 !== undefined) patch.test_phone_e164 = testPhoneE164;
      if (parsed.send_interval_ms !== undefined) patch.send_interval_ms = parsed.send_interval_ms;
      if (parsed.error_pause_threshold !== undefined) {
        patch.error_pause_threshold = parsed.error_pause_threshold;
      }

      const { data: updated, error } = await supabase
        .from('whatsapp_settings')
        .update(patch)
        .eq('id', 1)
        .select('*')
        .single();

      if (error) throw new AppError(error.message, 500, 'SETTINGS_UPDATE_FAILED');
      return NextResponse.json({ settings: updated });
    }

    // Test d'envoi uniquement vers le numéro de test administrateur configuré
    const { data: settings } = await supabase
      .from('whatsapp_settings')
      .select('test_phone_e164')
      .eq('id', 1)
      .maybeSingle();

    const targetRaw = settings?.test_phone_e164 || parsed.phone;
    if (!targetRaw) {
      throw new AppError(
        'Configurez d’abord un numéro de test administrateur avant d’envoyer un message test.',
        400,
        'TEST_PHONE_REQUIRED'
      );
    }
    const norm = normalizePhoneToE164(targetRaw);
    if (norm.status !== 'VALID' || !norm.e164) {
      throw new AppError('Numéro de test invalide.', 400, 'INVALID_PHONE');
    }

    // Sécurité : si un numéro est configuré en DB, n'autoriser que ce numéro de test
    if (settings?.test_phone_e164 && parsed.phone) {
      const providedNorm = normalizePhoneToE164(parsed.phone);
      if (providedNorm.e164 !== settings.test_phone_e164) {
        throw new AppError(
          'Les messages de test ne peuvent être envoyés qu’au numéro de test configuré.',
          403,
          'TEST_PHONE_MISMATCH'
        );
      }
    }

    const appUrl = (process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000').replace(/\/+$/, '');
    const allowExperimentalInteractive =
      process.env.GOWA_ALLOW_EXPERIMENTAL_INTERACTIVE === 'true';
    let result;
    if (parsed.action === 'test_interactive') {
      const fallbackText = `Test GOWA sécurisé — Plateforme de Parrainage IUT Douala : ${appUrl}`;
      result = allowExperimentalInteractive
        ? await sendGowaInteractiveUrl({
            phoneE164: norm.e164,
            text: 'Test interactif GOWA — Plateforme de Parrainage IUT Douala (Club GI).',
            footer: 'Diagnostic Administration',
            displayText: 'Ouvrir la plateforme',
            url: appUrl,
            fallbackText,
          })
        : await sendGowaText({
            phoneE164: norm.e164,
            message: fallbackText,
          });
    } else if (parsed.action === 'test_general_announcement') {
      const content = buildGeneralAnnouncementContent({
        fullName: 'Administrateur Test',
        phoneE164: norm.e164,
        language: parsed.language,
        customBody: parsed.custom_body,
        customButtonWhy: parsed.custom_button_why,
        customButtonHow: parsed.custom_button_how,
      });
      result = allowExperimentalInteractive
        ? await sendGowaInteractiveButtons({
            phoneE164: norm.e164,
            body: content.messageText,
            footer: content.footer,
            buttons: content.buttons,
            fallbackText: content.fallbackText,
          })
        : await sendGowaText({
            phoneE164: norm.e164,
            message: content.fallbackText,
          });
    } else {
      result = await sendGowaText({
        phoneE164: norm.e164,
        message: 'Test de connexion GOWA réussi — Plateforme de Parrainage IUT Douala (Club GI).',
      });
    }

    await logWhatsappActivity({
      actorType: 'ADMIN',
      actorId: admin.id,
      action:
        parsed.action === 'test_interactive'
          ? 'GOWA_TEST_INTERACTIVE'
          : parsed.action === 'test_general_announcement'
          ? 'GOWA_TEST_GENERAL_ANNOUNCEMENT'
          : 'GOWA_TEST_TEXT',
      targetType: 'phone',
      targetId: norm.e164,
      result: result.ok ? 'SUCCESS' : 'FAILED',
      errorReason: result.error ?? null,
      metadata: { messageId: result.messageId, usedFallback: result.usedFallback },
    });

    if (!result.ok) {
      throw new AppError(result.error || 'Échec de l’envoi test GOWA.', 502, 'GOWA_SEND_FAILED');
    }

    return NextResponse.json({ sent: result });
  } catch (error) {
    return handleApiError(error);
  }
}
