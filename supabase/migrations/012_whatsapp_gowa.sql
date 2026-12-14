-- ==============================================================================
-- Migration 012 : Module WhatsApp GOWA natif, consentements, liens d'accès,
--                 modèles de messages, campagnes programmables et file d'attente
-- ==============================================================================

-- 1. Paramètres et diagnostic GOWA (aucun secret stocké en base)
CREATE TABLE IF NOT EXISTS public.whatsapp_settings (
  id INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  gowa_version TEXT,
  device_status TEXT NOT NULL DEFAULT 'unknown',
  connected_phone TEXT,
  last_checked_at TIMESTAMPTZ,
  last_webhook_at TIMESTAMPTZ,
  last_error TEXT,
  test_phone_e164 TEXT,
  send_interval_ms INTEGER NOT NULL DEFAULT 3000 CHECK (send_interval_ms BETWEEN 500 AND 60000),
  error_pause_threshold INTEGER NOT NULL DEFAULT 5 CHECK (error_pause_threshold BETWEEN 1 AND 100),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO public.whatsapp_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

-- 2. Accès WhatsApp et vérification E.164 des parrains officiels
CREATE TABLE IF NOT EXISTS public.sponsor_whatsapp_access (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  eligible_parrain_id UUID NOT NULL UNIQUE REFERENCES public.eligible_parrains(id) ON DELETE CASCADE,
  participant_id UUID NOT NULL REFERENCES public.participants(id) ON DELETE CASCADE,
  campaign_id UUID NOT NULL REFERENCES public.selection_campaigns(id) ON DELETE CASCADE,
  phone_e164 TEXT,
  phone_status TEXT NOT NULL DEFAULT 'UNVERIFIED' CHECK (
    phone_status IN ('VALID', 'MISSING', 'INVALID', 'DUPLICATE', 'NOT_ON_WHATSAPP', 'AMBIGUOUS', 'UNVERIFIED')
  ),
  whatsapp_jid TEXT,
  whatsapp_lid TEXT,
  authorized BOOLEAN NOT NULL DEFAULT true,
  authorized_at TIMESTAMPTZ DEFAULT NOW(),
  suspended_at TIMESTAMPTZ,
  suspended_reason TEXT,
  needs_review BOOLEAN NOT NULL DEFAULT false,
  review_note TEXT,
  last_access_requested_at TIMESTAMPTZ,
  access_request_count INTEGER NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sponsor_wa_campaign ON public.sponsor_whatsapp_access(campaign_id);
CREATE INDEX IF NOT EXISTS idx_sponsor_wa_phone ON public.sponsor_whatsapp_access(phone_e164) WHERE phone_e164 IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_sponsor_wa_review ON public.sponsor_whatsapp_access(needs_review) WHERE needs_review = true;

-- 3. Jetons d'accès parrain à usage unique (hash SHA-256 uniquement)
CREATE TABLE IF NOT EXISTS public.whatsapp_access_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  token_hash TEXT NOT NULL UNIQUE,
  eligible_parrain_id UUID NOT NULL REFERENCES public.eligible_parrains(id) ON DELETE CASCADE,
  campaign_id UUID NOT NULL REFERENCES public.selection_campaigns(id) ON DELETE CASCADE,
  sender_jid TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_wa_tokens_parrain ON public.whatsapp_access_tokens(eligible_parrain_id, created_at DESC);

-- 4. Consentements et désinscriptions STOP/ARRET
CREATE TABLE IF NOT EXISTS public.whatsapp_consents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  participant_id UUID NOT NULL UNIQUE REFERENCES public.participants(id) ON DELETE CASCADE,
  phone_e164 TEXT,
  status TEXT NOT NULL DEFAULT 'MISSING' CHECK (status IN ('GRANTED', 'REVOKED', 'MISSING', 'UNVERIFIED')),
  category TEXT NOT NULL DEFAULT 'OFFICIAL_SPONSORSHIP',
  consent_source TEXT NOT NULL,
  consented_at TIMESTAMPTZ,
  policy_version TEXT NOT NULL DEFAULT 'v1-2026',
  revoked_at TIMESTAMPTZ,
  revocation_reason TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_wa_consents_phone ON public.whatsapp_consents(phone_e164) WHERE phone_e164 IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_wa_consents_status ON public.whatsapp_consents(status);

-- 5. Modèles de messages personnalisables
CREATE TABLE IF NOT EXISTS public.whatsapp_message_templates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  template_key TEXT NOT NULL UNIQUE CHECK (template_key IN ('FILLEUL_OFFICIAL', 'PARRAIN_OFFICIAL', 'PARRAIN_ACCESS')),
  name TEXT NOT NULL,
  body_template TEXT NOT NULL,
  button_label TEXT,
  footer_text TEXT,
  updated_by UUID REFERENCES public.admin_profiles(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO public.whatsapp_message_templates (template_key, name, body_template, button_label, footer_text)
VALUES
  (
    'FILLEUL_OFFICIAL',
    'Notification officielle — Filleul',
    E'Bonjour {{nom_filleul}},\n\nDans le cadre de la campagne officielle de parrainage du {{departement}} de l''{{etablissement}}, nous vous informons que votre parrain/marraine est :\n\n{{nom_parrain}}\n\nContact WhatsApp : {{numero_parrain}}\n\nVous pouvez consulter et télécharger votre attestation de parrainage via le bouton ci-dessous.\n\nMerci.',
    'Consulter mon attestation',
    'Club GI • IUT de Douala'
  ),
  (
    'PARRAIN_OFFICIAL',
    'Notification officielle — Parrain / Marraine',
    E'Bonjour {{nom_parrain}},\n\nLa campagne officielle de parrainage du {{departement}} de l''{{etablissement}} est maintenant disponible.\n\nVoici la liste de vos filleuls :\n\n{{liste_filleuls}}\n\nVous pouvez consulter vos informations de parrainage et votre attestation depuis votre espace personnel.\n\nMerci pour votre participation.',
    'Voir mes filleuls et mon attestation',
    'Club GI • IUT de Douala'
  ),
  (
    'PARRAIN_ACCESS',
    'Accès sécurisé à la réattribution',
    E'Bonjour {{nom_parrain}}.\n\nVotre identité a été vérifiée. Vous pouvez maintenant accéder à votre espace de réattribution.\n\nCliquez sur le bouton ci-dessous pour continuer.',
    'Accéder à mon espace',
    'Club GI • IUT de Douala'
  )
ON CONFLICT (template_key) DO NOTHING;

-- 6. Campagnes WhatsApp programmables
CREATE TABLE IF NOT EXISTS public.whatsapp_campaigns (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  selection_campaign_id UUID NOT NULL REFERENCES public.selection_campaigns(id) ON DELETE RESTRICT,
  name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (
    status IN ('DRAFT', 'SCHEDULED', 'RUNNING', 'PAUSED', 'COMPLETED', 'CANCELLED')
  ),
  include_filleuls BOOLEAN NOT NULL DEFAULT true,
  include_parrains BOOLEAN NOT NULL DEFAULT true,
  scheduled_at_utc TIMESTAMPTZ,
  started_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  paused_at TIMESTAMPTZ,
  cancelled_at TIMESTAMPTZ,
  pause_reason TEXT,
  error_threshold INTEGER NOT NULL DEFAULT 5 CHECK (error_threshold BETWEEN 1 AND 100),
  consecutive_errors INTEGER NOT NULL DEFAULT 0,
  send_interval_ms INTEGER NOT NULL DEFAULT 3000 CHECK (send_interval_ms BETWEEN 500 AND 60000),
  snapshot_hash TEXT,
  created_by UUID REFERENCES public.admin_profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_wa_campaigns_status ON public.whatsapp_campaigns(status, scheduled_at_utc);

-- 7. Instantané immuable des destinataires au moment de la programmation
CREATE TABLE IF NOT EXISTS public.whatsapp_campaign_recipients (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  whatsapp_campaign_id UUID NOT NULL REFERENCES public.whatsapp_campaigns(id) ON DELETE CASCADE,
  participant_id UUID NOT NULL REFERENCES public.participants(id) ON DELETE CASCADE,
  recipient_role TEXT NOT NULL CHECK (recipient_role IN ('FILLEUL', 'PARRAIN')),
  phone_e164 TEXT NOT NULL,
  display_name TEXT,
  snapshot_payload JSONB NOT NULL,
  access_token_revoked BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (whatsapp_campaign_id, participant_id, recipient_role)
);

-- 8. File d'attente persistante avec idempotence et statuts GOWA
CREATE TABLE IF NOT EXISTS public.whatsapp_message_queue (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  whatsapp_campaign_id UUID NOT NULL REFERENCES public.whatsapp_campaigns(id) ON DELETE CASCADE,
  recipient_id UUID NOT NULL REFERENCES public.whatsapp_campaign_recipients(id) ON DELETE CASCADE,
  participant_id UUID NOT NULL REFERENCES public.participants(id) ON DELETE CASCADE,
  recipient_role TEXT NOT NULL CHECK (recipient_role IN ('FILLEUL', 'PARRAIN')),
  phone_e164 TEXT NOT NULL,
  idempotency_key TEXT NOT NULL UNIQUE,
  message_text TEXT NOT NULL,
  button_label TEXT,
  button_url TEXT,
  fallback_text TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (
    status IN ('pending', 'processing', 'submitted', 'delivered', 'read', 'failed', 'unknown', 'cancelled')
  ),
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 3,
  next_retry_at TIMESTAMPTZ,
  gowa_message_id TEXT,
  used_fallback BOOLEAN NOT NULL DEFAULT false,
  error_message TEXT,
  locked_at TIMESTAMPTZ,
  submitted_at TIMESTAMPTZ,
  delivered_at TIMESTAMPTZ,
  read_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (whatsapp_campaign_id, participant_id, recipient_role)
);

CREATE INDEX IF NOT EXISTS idx_wa_queue_campaign_status ON public.whatsapp_message_queue(whatsapp_campaign_id, status);
CREATE INDEX IF NOT EXISTS idx_wa_queue_gowa_msg ON public.whatsapp_message_queue(gowa_message_id) WHERE gowa_message_id IS NOT NULL;

-- 9. Événements webhook (déduplication) & Journal d'activité WhatsApp
CREATE TABLE IF NOT EXISTS public.whatsapp_webhook_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id TEXT NOT NULL UNIQUE,
  event_type TEXT NOT NULL,
  sender_jid TEXT,
  signature_valid BOOLEAN NOT NULL,
  payload_summary JSONB,
  processed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.whatsapp_activity_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_type TEXT NOT NULL,
  actor_id UUID,
  action TEXT NOT NULL,
  target_type TEXT,
  target_id TEXT,
  result TEXT NOT NULL DEFAULT 'SUCCESS',
  error_reason TEXT,
  metadata JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_wa_activity_created ON public.whatsapp_activity_logs(created_at DESC);

-- 10. RLS strict : aucun accès direct anon/authenticated
ALTER TABLE public.whatsapp_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sponsor_whatsapp_access ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.whatsapp_access_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.whatsapp_consents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.whatsapp_message_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.whatsapp_campaigns ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.whatsapp_campaign_recipients ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.whatsapp_message_queue ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.whatsapp_webhook_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.whatsapp_activity_logs ENABLE ROW LEVEL SECURITY;

-- 11. Fonctions RPC atomiques
CREATE OR REPLACE FUNCTION public.consume_whatsapp_access_token(p_token_hash TEXT)
RETURNS TABLE (eligible_parrain_id UUID, campaign_id UUID)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  RETURN QUERY
  UPDATE public.whatsapp_access_tokens t
  SET consumed_at = NOW()
  WHERE t.token_hash = p_token_hash
    AND t.consumed_at IS NULL
    AND t.expires_at > NOW()
  RETURNING t.eligible_parrain_id, t.campaign_id;
END;
$$;

REVOKE ALL ON FUNCTION public.consume_whatsapp_access_token(TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.consume_whatsapp_access_token(TEXT) TO service_role;

CREATE OR REPLACE FUNCTION public.claim_next_whatsapp_queue_item(p_campaign_id UUID DEFAULT NULL)
RETURNS SETOF public.whatsapp_message_queue
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_id UUID;
BEGIN
  SELECT q.id INTO v_id
  FROM public.whatsapp_message_queue q
  JOIN public.whatsapp_campaigns c ON c.id = q.whatsapp_campaign_id
  WHERE q.status = 'pending'
    AND (q.next_retry_at IS NULL OR q.next_retry_at <= NOW())
    AND (p_campaign_id IS NULL OR q.whatsapp_campaign_id = p_campaign_id)
    AND c.status = 'RUNNING'
  ORDER BY q.updated_at ASC
  LIMIT 1
  FOR UPDATE OF q SKIP LOCKED;

  IF v_id IS NULL THEN
    RETURN;
  END IF;

  RETURN QUERY
  UPDATE public.whatsapp_message_queue q
  SET status = 'processing',
      locked_at = NOW(),
      attempts = q.attempts + 1,
      updated_at = NOW()
  WHERE q.id = v_id
  RETURNING q.*;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_next_whatsapp_queue_item(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_next_whatsapp_queue_item(UUID) TO service_role;
