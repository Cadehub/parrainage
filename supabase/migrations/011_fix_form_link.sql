-- ============================================================================
-- Migration 011 : Correction de admin_manage_form_link (sans dépendance au
--                 schéma extensions pour gen_random_bytes, et unicité sur
--                 les campagnes non finalisées uniquement)
-- ============================================================================

ALTER TABLE public.selection_campaigns
  DROP CONSTRAINT IF EXISTS selection_campaigns_form_token_key;

DROP INDEX IF EXISTS public.uq_active_campaign_form_token;
CREATE UNIQUE INDEX uq_active_campaign_form_token
  ON public.selection_campaigns (form_token)
  WHERE form_token IS NOT NULL AND status <> 'FINALIZED';

-- Désactiver les anciens liens des campagnes déjà finalisées
UPDATE public.selection_campaigns
SET form_link_active = false
WHERE status = 'FINALIZED';

CREATE OR REPLACE FUNCTION public.admin_manage_form_link(
  p_campaign UUID,
  p_action   TEXT,
  p_token    TEXT DEFAULT NULL,
  p_admin    UUID DEFAULT NULL
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_c     public.selection_campaigns%ROWTYPE;
  v_clean TEXT;
BEGIN
  SELECT * INTO v_c FROM public.selection_campaigns WHERE id = p_campaign FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Campagne introuvable.';
  END IF;

  IF p_action = 'disable' THEN
    UPDATE public.selection_campaigns
    SET form_link_active = false
    WHERE id = p_campaign;

    PERFORM public._campaign_audit(
      p_admin, 'CAMPAIGN_FORM_LINK_DISABLED', 'campaign', p_campaign, NULL, NULL
    );
    RETURN jsonb_build_object('active', false, 'form_token', v_c.form_token);
  END IF;

  v_clean := NULLIF(regexp_replace(lower(btrim(coalesce(p_token, ''))), '[^a-z0-9_-]', '', 'g'), '');
  IF v_clean IS NULL OR char_length(v_clean) < 4 THEN
    v_clean := 'camp-' || substr(md5(random()::text || clock_timestamp()::text || p_campaign::text), 1, 10);
  END IF;

  UPDATE public.selection_campaigns
  SET form_token = v_clean,
      form_link_active = true,
      form_link_created_at = now()
  WHERE id = p_campaign;

  PERFORM public._campaign_audit(
    p_admin, 'CAMPAIGN_FORM_LINK_CREATED', 'campaign', p_campaign,
    jsonb_build_object('form_token', v_clean), NULL
  );

  RETURN jsonb_build_object('active', true, 'form_token', v_clean);
EXCEPTION WHEN unique_violation THEN
  RAISE EXCEPTION 'Ce libellé de lien est déjà utilisé par une campagne active.';
END;
$$;

REVOKE ALL ON FUNCTION public.admin_manage_form_link(UUID, TEXT, TEXT, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_manage_form_link(UUID, TEXT, TEXT, UUID) TO service_role;
