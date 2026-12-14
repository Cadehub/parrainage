import crypto from 'crypto';
import { createServiceSupabaseClient } from '@/lib/supabase/admin';

export interface GowaServerConfig {
  configured: boolean;
  baseUrl: string | null;
  username: string | null;
  password: string | null;
  deviceId: string | null;
  webhookSecret: string | null;
  botNumber: string | null;
}

export function getGowaServerConfig(): GowaServerConfig {
  const baseUrl = process.env.GOWA_BASE_URL?.trim().replace(/\/+$/, '') || null;
  const username = process.env.GOWA_USERNAME?.trim() || null;
  const password = process.env.GOWA_PASSWORD?.trim() || null;
  const deviceId = process.env.GOWA_DEVICE_ID?.trim() || null;
  const webhookSecret = process.env.GOWA_WEBHOOK_SECRET?.trim() || null;
  const botNumber = process.env.WHATSAPP_BOT_NUMBER?.trim() || null;

  return {
    configured: Boolean(baseUrl),
    baseUrl,
    username,
    password,
    deviceId,
    webhookSecret,
    botNumber,
  };
}

export function buildWhatsappBotLink(message: string): string | null {
  const bot = process.env.WHATSAPP_BOT_NUMBER?.trim().replace(/[^\d]/g, '');
  if (!bot) return null;
  return `https://wa.me/${bot}?text=${encodeURIComponent(message)}`;
}

function buildGowaHeaders(cfg: GowaServerConfig, extra?: Record<string, string>): HeadersInit {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...extra,
  };
  if (cfg.username && cfg.password) {
    const token = Buffer.from(`${cfg.username}:${cfg.password}`, 'utf8').toString('base64');
    headers.Authorization = `Basic ${token}`;
  }
  if (cfg.deviceId) {
    headers['X-Device-Id'] = cfg.deviceId;
  }
  return headers;
}

export interface GowaDiagnosticResult {
  configured: boolean;
  reachable: boolean;
  version: string | null;
  deviceStatus: string;
  connectedPhone: string | null;
  error: string | null;
}

export async function checkGowaConnection(): Promise<GowaDiagnosticResult> {
  const cfg = getGowaServerConfig();
  const supabase = createServiceSupabaseClient();

  if (!cfg.configured || !cfg.baseUrl) {
    const res: GowaDiagnosticResult = {
      configured: false,
      reachable: false,
      version: null,
      deviceStatus: 'not_configured',
      connectedPhone: cfg.botNumber,
      error: 'GOWA_BASE_URL non configuré dans les variables d’environnement serveur.',
    };
    await supabase
      .from('whatsapp_settings')
      .update({
        device_status: res.deviceStatus,
        last_checked_at: new Date().toISOString(),
        last_error: res.error,
        updated_at: new Date().toISOString(),
      })
      .eq('id', 1);
    return res;
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);

  try {
    // GOWA v8+ utilise /devices, versions antérieures /app/devices
    let resp = await fetch(`${cfg.baseUrl}/devices`, {
      method: 'GET',
      headers: buildGowaHeaders(cfg),
      signal: controller.signal,
      cache: 'no-store',
    });

    if (resp.status === 404) {
      resp = await fetch(`${cfg.baseUrl}/app/devices`, {
        method: 'GET',
        headers: buildGowaHeaders(cfg),
        signal: controller.signal,
        cache: 'no-store',
      });
    }

    const versionHeader = resp.headers.get('x-gowa-version') || resp.headers.get('server') || null;
    const json = await resp.json().catch(() => null);

    if (!resp.ok) {
      const errMsg = json?.message || `HTTP ${resp.status}`;
      await supabase
        .from('whatsapp_settings')
        .update({
          device_status: 'error',
          gowa_version: versionHeader,
          last_checked_at: new Date().toISOString(),
          last_error: errMsg,
          updated_at: new Date().toISOString(),
        })
        .eq('id', 1);

      return {
        configured: true,
        reachable: false,
        version: versionHeader,
        deviceStatus: 'error',
        connectedPhone: cfg.botNumber,
        error: errMsg,
      };
    }

    const devices: Array<Record<string, unknown>> = Array.isArray(json?.results)
      ? json.results
      : Array.isArray(json?.data)
      ? json.data
      : Array.isArray(json)
      ? json
      : [];

    const matched = cfg.deviceId
      ? devices.find((d) => String(d.id || d.device_id || '') === cfg.deviceId) ?? devices[0]
      : devices[0];

    const connectedPhone =
      (matched?.device as string | undefined) ||
      (matched?.jid as string | undefined)?.split('@')[0] ||
      cfg.botNumber ||
      null;

    // Vérifier aussi /devices/{device_id}/status pour des booléens is_connected / is_logged_in exacts
    let statusBoolConnected: boolean | null = null;
    if (cfg.deviceId) {
      const stResp = await fetch(
        `${cfg.baseUrl}/devices/${encodeURIComponent(cfg.deviceId)}/status`,
        {
          method: 'GET',
          headers: buildGowaHeaders(cfg),
          signal: controller.signal,
          cache: 'no-store',
        }
      ).catch(() => null);
      if (stResp?.ok) {
        const stJson = await stResp.json().catch(() => null);
        if (stJson?.results && typeof stJson.results.is_logged_in === 'boolean') {
          statusBoolConnected =
            Boolean(stJson.results.is_connected) && Boolean(stJson.results.is_logged_in);
        }
      }
    }

    const rawState = String(
      matched?.state ?? matched?.status ?? (devices.length === 0 ? 'disconnected' : 'unknown')
    ).toLowerCase();
    const isExplicitlyDisconnected =
      rawState.includes('disconnect') ||
      rawState.includes('logged_out') ||
      rawState.includes('logout') ||
      rawState === 'offline' ||
      rawState === 'unknown';
    const isExplicitlyConnected =
      !isExplicitlyDisconnected &&
      (rawState === 'connected' ||
        rawState === 'logged_in' ||
        rawState === 'online' ||
        rawState === 'ready');

    const deviceStatus =
      statusBoolConnected === true || (statusBoolConnected === null && isExplicitlyConnected)
        ? 'connected'
        : 'disconnected';

    const detectedVersion = (json?.version as string | undefined) || versionHeader || 'GOWA Multi-Device';
    const statusErr =
      deviceStatus === 'connected'
        ? null
        : 'Appareil WhatsApp déconnecté — scannez le QR code ou utilisez un code de jumelage dans Diagnostic GOWA.';

    await supabase
      .from('whatsapp_settings')
      .update({
        gowa_version: detectedVersion,
        device_status: deviceStatus,
        connected_phone: connectedPhone,
        last_checked_at: new Date().toISOString(),
        last_error: statusErr,
        updated_at: new Date().toISOString(),
      })
      .eq('id', 1);

    return {
      configured: true,
      reachable: true,
      version: detectedVersion,
      deviceStatus,
      connectedPhone,
      error: statusErr,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Erreur réseau GOWA';
    await supabase
      .from('whatsapp_settings')
      .update({
        device_status: 'unreachable',
        last_checked_at: new Date().toISOString(),
        last_error: msg,
        updated_at: new Date().toISOString(),
      })
      .eq('id', 1);

    return {
      configured: true,
      reachable: false,
      version: null,
      deviceStatus: 'unreachable',
      connectedPhone: cfg.botNumber,
      error: msg,
    };
  } finally {
    clearTimeout(timeout);
  }
}

export async function isPhoneOnWhatsapp(phoneE164: string): Promise<{
  checked: boolean;
  registered: boolean;
  disconnectedError?: boolean;
}> {
  const cfg = getGowaServerConfig();
  if (!cfg.configured || !cfg.baseUrl) {
    return { checked: false, registered: true };
  }
  const target = phoneE164.replace(/^\+/, '');
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    const resp = await fetch(
      `${cfg.baseUrl}/user/check?phone=${encodeURIComponent(`${target}@s.whatsapp.net`)}`,
      {
        method: 'GET',
        headers: buildGowaHeaders(cfg),
        signal: controller.signal,
        cache: 'no-store',
      }
    );
    const json = await resp.json().catch(() => null);
    if (!resp.ok) {
      const msg = String(json?.message ?? json?.code ?? '').toLowerCase();
      if (msg.includes('invalid or empty') || msg.includes('invalid_wa_cli') || msg.includes('not initialized')) {
        return { checked: false, registered: false, disconnectedError: true };
      }
      return { checked: false, registered: true };
    }
    if (typeof json?.results?.is_on_whatsapp === 'boolean') {
      return { checked: true, registered: json.results.is_on_whatsapp };
    }
    return { checked: false, registered: true };
  } catch {
    return { checked: false, registered: true };
  } finally {
    clearTimeout(timeout);
  }
}

export async function requestGowaQrLogin(): Promise<{
  ok: boolean;
  qrDataUrl: string | null;
  qrDuration: number;
  error?: string;
}> {
  const cfg = getGowaServerConfig();
  if (!cfg.configured || !cfg.baseUrl || !cfg.deviceId) {
    return { ok: false, qrDataUrl: null, qrDuration: 30, error: 'GOWA_BASE_URL ou GOWA_DEVICE_ID non configuré.' };
  }
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12000);
  try {
    const resp = await fetch(
      `${cfg.baseUrl}/devices/${encodeURIComponent(cfg.deviceId)}/login`,
      {
        method: 'GET',
        headers: buildGowaHeaders(cfg),
        signal: controller.signal,
        cache: 'no-store',
      }
    );
    const json = await resp.json().catch(() => null);
    if (!resp.ok) {
      return {
        ok: false,
        qrDataUrl: null,
        qrDuration: 30,
        error: json?.message || `HTTP ${resp.status}`,
      };
    }

    const qrLink = json?.results?.qr_link as string | undefined;
    const qrDuration = Number(json?.results?.qr_duration ?? 30);
    if (!qrLink) {
      return { ok: false, qrDataUrl: null, qrDuration, error: 'Lien QR non retourné par GOWA.' };
    }

    // Télécharger l'image QR côté serveur pour l'afficher en toute sécurité sans exposer GOWA
    const resolvedUrl = qrLink.startsWith('http')
      ? qrLink.replace(/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?/i, cfg.baseUrl)
      : `${cfg.baseUrl}/${qrLink.replace(/^\/+/, '')}`;
    const imgResp = await fetch(resolvedUrl, {
      method: 'GET',
      headers: buildGowaHeaders(cfg),
      signal: controller.signal,
      cache: 'no-store',
    });
    if (!imgResp.ok) {
      return { ok: false, qrDataUrl: null, qrDuration, error: 'Impossible de charger l’image QR.' };
    }
    const buf = Buffer.from(await imgResp.arrayBuffer());
    const mime = imgResp.headers.get('content-type') || 'image/png';
    return {
      ok: true,
      qrDataUrl: `data:${mime};base64,${buf.toString('base64')}`,
      qrDuration,
    };
  } catch (err) {
    return {
      ok: false,
      qrDataUrl: null,
      qrDuration: 30,
      error: err instanceof Error ? err.message : 'Erreur QR GOWA',
    };
  } finally {
    clearTimeout(timeout);
  }
}

export async function requestGowaPairingCode(phoneE164: string): Promise<{
  ok: boolean;
  pairCode: string | null;
  error?: string;
}> {
  const cfg = getGowaServerConfig();
  if (!cfg.configured || !cfg.baseUrl || !cfg.deviceId) {
    return { ok: false, pairCode: null, error: 'GOWA_BASE_URL ou GOWA_DEVICE_ID non configuré.' };
  }
  const target = phoneE164.replace(/^\+/, '');
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12000);
  try {
    let resp = await fetch(
      `${cfg.baseUrl}/devices/${encodeURIComponent(cfg.deviceId)}/login/code?phone=${encodeURIComponent(target)}`,
      {
        method: 'POST',
        headers: buildGowaHeaders(cfg),
        body: JSON.stringify({ phone: target }),
        signal: controller.signal,
      }
    );
    if (resp.status === 404) {
      resp = await fetch(
        `${cfg.baseUrl}/app/login-with-code?phone=${encodeURIComponent(target)}`,
        {
          method: 'GET',
          headers: buildGowaHeaders(cfg),
          signal: controller.signal,
        }
      );
    }
    const json = await resp.json().catch(() => null);
    if (!resp.ok) {
      return { ok: false, pairCode: null, error: json?.message || `HTTP ${resp.status}` };
    }
    return {
      ok: true,
      pairCode:
        (json?.results?.pair_code as string | undefined) ||
        (json?.results?.code as string | undefined) ||
        (json?.pair_code as string | undefined) ||
        null,
    };
  } catch (err) {
    return {
      ok: false,
      pairCode: null,
      error: err instanceof Error ? err.message : 'Erreur jumelage GOWA',
    };
  } finally {
    clearTimeout(timeout);
  }
}

export interface GowaSendResult {
  ok: boolean;
  messageId: string | null;
  usedFallback: boolean;
  uncertainTimeout?: boolean;
  error?: string;
}

export async function sendGowaText(params: {
  phoneE164: string;
  message: string;
}): Promise<GowaSendResult> {
  const cfg = getGowaServerConfig();
  if (!cfg.configured || !cfg.baseUrl) {
    return { ok: false, messageId: null, usedFallback: false, error: 'GOWA_BASE_URL non configuré.' };
  }

  const target = params.phoneE164.replace(/^\+/, '');
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);

  try {
    const resp = await fetch(`${cfg.baseUrl}/send/message`, {
      method: 'POST',
      headers: buildGowaHeaders(cfg),
      body: JSON.stringify({
        phone: `${target}@s.whatsapp.net`,
        message: params.message,
      }),
      signal: controller.signal,
    });

    const json = await resp.json().catch(() => null);
    if (!resp.ok) {
      return {
        ok: false,
        messageId: null,
        usedFallback: false,
        error: json?.message || `HTTP ${resp.status}`,
      };
    }

    const messageId =
      (json?.results?.message_id as string | undefined) ||
      (json?.message_id as string | undefined) ||
      null;

    return { ok: true, messageId, usedFallback: false };
  } catch (err) {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    return {
      ok: false,
      messageId: null,
      usedFallback: false,
      uncertainTimeout: isAbort,
      error: err instanceof Error ? err.message : 'Erreur d’envoi GOWA',
    };
  } finally {
    clearTimeout(timeout);
  }
}

export interface GowaQuickReplyButton {
  id: string;
  displayText: string;
}

export async function sendGowaInteractiveButtons(params: {
  phoneE164: string;
  body: string;
  footer?: string;
  buttons: GowaQuickReplyButton[];
  fallbackText: string;
}): Promise<GowaSendResult> {
  const cfg = getGowaServerConfig();
  if (!cfg.configured || !cfg.baseUrl) {
    return { ok: false, messageId: null, usedFallback: false, error: 'GOWA_BASE_URL non configuré.' };
  }

  const target = params.phoneE164.replace(/^\+/, '');
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);

  try {
    const resp = await fetch(`${cfg.baseUrl}/send/interactive`, {
      method: 'POST',
      headers: buildGowaHeaders(cfg),
      body: JSON.stringify({
        phone: `${target}@s.whatsapp.net`,
        body: params.body,
        footer: params.footer || 'Club GI • IUT de Douala',
        buttons: params.buttons.map((b) => ({
          name: 'quick_reply',
          params: {
            display_text: b.displayText.slice(0, 25),
            id: b.id,
          },
        })),
      }),
      signal: controller.signal,
    });

    if (resp.ok) {
      const json = await resp.json().catch(() => null);
      const messageId =
        (json?.results?.message_id as string | undefined) ||
        (json?.message_id as string | undefined) ||
        null;
      return { ok: true, messageId, usedFallback: false };
    }

    if (resp.status >= 400 && resp.status !== 401 && resp.status !== 403) {
      const fallbackRes = await sendGowaText({
        phoneE164: params.phoneE164,
        message: params.fallbackText,
      });
      return {
        ...fallbackRes,
        usedFallback: true,
      };
    }

    const errJson = await resp.json().catch(() => null);
    return {
      ok: false,
      messageId: null,
      usedFallback: false,
      error: errJson?.message || `HTTP ${resp.status}`,
    };
  } catch (err) {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    if (isAbort) {
      return {
        ok: false,
        messageId: null,
        usedFallback: false,
        uncertainTimeout: true,
        error: 'Timeout lors de l’envoi interactif GOWA (état incertain).',
      };
    }
    const fallbackRes = await sendGowaText({
      phoneE164: params.phoneE164,
      message: params.fallbackText,
    });
    return {
      ...fallbackRes,
      usedFallback: true,
    };
  } finally {
    clearTimeout(timeout);
  }
}

export async function sendGowaInteractiveUrl(params: {
  phoneE164: string;
  text: string;
  footer?: string;
  displayText: string;
  url: string;
  fallbackText: string;
}): Promise<GowaSendResult> {
  const cfg = getGowaServerConfig();
  if (!cfg.configured || !cfg.baseUrl) {
    return { ok: false, messageId: null, usedFallback: false, error: 'GOWA_BASE_URL non configuré.' };
  }

  const target = params.phoneE164.replace(/^\+/, '');
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);

  try {
    const resp = await fetch(`${cfg.baseUrl}/send/interactive`, {
      method: 'POST',
      headers: buildGowaHeaders(cfg),
      body: JSON.stringify({
        phone: `${target}@s.whatsapp.net`,
        body: params.text,
        footer: params.footer || 'Club GI • IUT de Douala',
        buttons: [
          {
            name: 'cta_url',
            params: {
              display_text: params.displayText,
              url: params.url,
            },
          },
        ],
      }),
      signal: controller.signal,
    });

    if (resp.ok) {
      const json = await resp.json().catch(() => null);
      const messageId =
        (json?.results?.message_id as string | undefined) ||
        (json?.message_id as string | undefined) ||
        null;
      return { ok: true, messageId, usedFallback: false };
    }

    // Repli automatique en message texte + URL si l'endpoint interactif n'est pas supporté ou échoue côté GOWA
    if (resp.status >= 400 && resp.status !== 401 && resp.status !== 403) {
      const fallbackRes = await sendGowaText({
        phoneE164: params.phoneE164,
        message: params.fallbackText,
      });
      return {
        ...fallbackRes,
        usedFallback: true,
      };
    }

    const errJson = await resp.json().catch(() => null);
    return {
      ok: false,
      messageId: null,
      usedFallback: false,
      error: errJson?.message || `HTTP ${resp.status}`,
    };
  } catch (err) {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    if (isAbort) {
      return {
        ok: false,
        messageId: null,
        usedFallback: false,
        uncertainTimeout: true,
        error: 'Timeout lors de l’envoi interactif GOWA (état incertain).',
      };
    }
    // Repli texte si erreur non-timeout
    const fallbackRes = await sendGowaText({
      phoneE164: params.phoneE164,
      message: params.fallbackText,
    });
    return {
      ...fallbackRes,
      usedFallback: true,
    };
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * Vérifie la signature HMAC-SHA256 de l'en-tête X-Hub-Signature-256 envoyé par GOWA.
 */
export function verifyGowaWebhookSignature(
  rawBody: string,
  signatureHeader: string | null | undefined,
  secretOverride?: string | null
): boolean {
  const secret = secretOverride ?? process.env.GOWA_WEBHOOK_SECRET?.trim();
  if (!secret || !signatureHeader) return false;

  const trimmed = signatureHeader.trim();
  const providedHex = trimmed.startsWith('sha256=') ? trimmed.slice(7) : trimmed;
  if (!/^[a-fA-F0-9]{64}$/.test(providedHex)) return false;

  const expectedHex = crypto.createHmac('sha256', secret).update(rawBody, 'utf8').digest('hex');
  try {
    return crypto.timingSafeEqual(Buffer.from(expectedHex, 'hex'), Buffer.from(providedHex, 'hex'));
  } catch {
    return false;
  }
}

export async function logWhatsappActivity(params: {
  actorType: 'ADMIN' | 'PARRAIN' | 'SYSTEM' | 'WEBHOOK' | 'WORKER';
  actorId?: string | null;
  action: string;
  targetType?: string | null;
  targetId?: string | null;
  result?: 'SUCCESS' | 'FAILED' | 'SKIPPED' | 'DENIED';
  errorReason?: string | null;
  metadata?: Record<string, unknown> | null;
}) {
  try {
    const supabase = createServiceSupabaseClient();
    await supabase.from('whatsapp_activity_logs').insert({
      actor_type: params.actorType,
      actor_id: params.actorId ?? null,
      action: params.action,
      target_type: params.targetType ?? null,
      target_id: params.targetId ?? null,
      result: params.result ?? 'SUCCESS',
      error_reason: params.errorReason ?? null,
      metadata: params.metadata ?? null,
    });
  } catch {
    // Le journal ne doit jamais casser le flux principal
  }
}
