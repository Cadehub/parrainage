-- ============================================================================
-- Migration 005 : Autorisation en masse de tous les parrains (et complétion
--                 des filières manquantes depuis le fichier source GRT2/GI2)
-- ============================================================================

-- 1. Compléter la filière des parrains importés depuis LISTE GLOBAL GRT2.csv / GI2.csv
--    lorsque la colonne filière du CSV était vide
UPDATE public.participants
SET filiere = CASE
  WHEN source_file ILIKE '%GRT%' THEN 'GRT'
  WHEN source_file ILIKE '%GI%'  THEN 'GI'
  ELSE filiere
END
WHERE role = 'PARRAIN'
  AND filiere IS NULL
  AND source_file IS NOT NULL;

-- 2. RPC d'autorisation de tous les parrains éligibles (ayant une famille GI/GRT)
CREATE OR REPLACE FUNCTION public.admin_authorize_all_parrains(
  p_campaign UUID,
  p_admin    UUID DEFAULT NULL
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_c     public.selection_campaigns%ROWTYPE;
  v_count INTEGER := 0;
BEGIN
  SELECT * INTO v_c FROM public.selection_campaigns WHERE id = p_campaign FOR UPDATE;
  IF NOT FOUND OR v_c.status = 'FINALIZED' THEN
    RAISE EXCEPTION 'Campagne introuvable ou déjà finalisée.';
  END IF;

  INSERT INTO public.eligible_parrains (campaign_id, participant_id, family, status, added_by)
  SELECT p_campaign, p.id, p.family, 'ACTIVE', p_admin
  FROM public.participants p
  WHERE p.role = 'PARRAIN'
    AND p.family IN ('GI', 'GRT')
  ON CONFLICT (campaign_id, participant_id)
  DO UPDATE SET
    status = 'ACTIVE',
    removed_at = NULL,
    family = EXCLUDED.family;

  GET DIAGNOSTICS v_count = ROW_COUNT;

  PERFORM public._campaign_audit(
    p_admin,
    'ELIGIBLE_PARRAINS_BULK_AUTHORIZED',
    'campaign',
    p_campaign,
    jsonb_build_object('authorized_count', v_count),
    NULL
  );

  RETURN jsonb_build_object('authorized', v_count);
END;
$$;

REVOKE ALL ON FUNCTION public.admin_authorize_all_parrains(UUID, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_authorize_all_parrains(UUID, UUID) TO service_role;

-- 3. Lors de la création d'une campagne, autoriser automatiquement tous les parrains existants
CREATE OR REPLACE FUNCTION public.admin_campaign_create(p_name TEXT, p_year TEXT, p_admin UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_id UUID;
BEGIN
  INSERT INTO public.selection_campaigns (name, academic_year, created_by)
  VALUES (p_name, p_year, p_admin)
  RETURNING id INTO v_id;

  PERFORM public._campaign_audit(
    p_admin,
    'CAMPAIGN_CREATED',
    'campaign',
    v_id,
    jsonb_build_object('name', p_name),
    NULL
  );

  PERFORM public.admin_authorize_all_parrains(v_id, p_admin);

  RETURN jsonb_build_object('id', v_id);
EXCEPTION WHEN unique_violation THEN
  RAISE EXCEPTION 'Une campagne non finalisée existe déjà.';
END;
$$;

REVOKE ALL ON FUNCTION public.admin_campaign_create(TEXT, TEXT, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_campaign_create(TEXT, TEXT, UUID) TO service_role;
