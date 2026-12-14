-- ============================================================================
-- Migration 009 : Autoriser admin_apply_distribution en CLOSED / RESOLUTION /
--                 VALIDATION et journaliser dans activity_logs
-- ============================================================================

CREATE OR REPLACE FUNCTION public.admin_apply_distribution(
  p_campaign UUID,
  p_items    JSONB,
  p_admin    UUID,
  p_proposal JSONB DEFAULT NULL
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_c     public.selection_campaigns%ROWTYPE;
  v_item  JSONB;
  v_f     UUID;
  v_e     UUID;
  v_edit  BOOLEAN;
  v_fam   TEXT;
  v_n     INTEGER := 0;
BEGIN
  SELECT * INTO v_c FROM public.selection_campaigns WHERE id = p_campaign FOR UPDATE;
  IF NOT FOUND OR v_c.status NOT IN ('CLOSED', 'RESOLUTION', 'VALIDATION') THEN
    RAISE EXCEPTION 'La répartition ne peut être appliquée qu''après clôture (Clôturée, Résolution ou Validation).';
  END IF;

  FOR v_item IN SELECT * FROM jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) LOOP
    v_f := (v_item ->> 'filleul_id')::uuid;
    v_e := (v_item ->> 'eligible_parrain_id')::uuid;
    v_edit := coalesce((v_item ->> 'edited')::boolean, false);

    -- Ignorer si déjà réservé ou validé
    IF EXISTS (
      SELECT 1 FROM public.campaign_allocations
      WHERE campaign_id = p_campaign AND filleul_id = v_f AND status IN ('RESERVED', 'VALIDATED')
    ) THEN
      CONTINUE;
    END IF;

    SELECT family INTO v_fam FROM public.eligible_parrains WHERE id = v_e;

    INSERT INTO public.campaign_allocations (
      campaign_id, filleul_id, eligible_parrain_id, source, status, created_by, reason
    ) VALUES (
      p_campaign, v_f, v_e,
      CASE WHEN v_edit THEN 'ADMIN_MANUAL' ELSE 'AUTO_PROPOSAL' END,
      'RESERVED',
      p_admin,
      CASE WHEN v_edit THEN 'Proposition automatique modifiée par l''administrateur' ELSE 'Répartition automatique validée' END
    );

    PERFORM public._campaign_sync_prefs(p_campaign, v_f, v_e, p_admin);
    PERFORM public._campaign_hist(
      p_campaign, v_f, NULL, v_e, 'AUTO_ALLOCATED',
      CASE WHEN v_edit THEN 'Proposition automatique modifiée manuellement' ELSE 'Répartition automatique des filleuls restants' END,
      p_admin
    );
    PERFORM public.log_parrain_activity(
      p_campaign, v_e, v_f, p_admin, v_fam, 'AUTO_DISTRIBUTED',
      jsonb_build_object('edited', v_edit)
    );
    v_n := v_n + 1;
  END LOOP;

  PERFORM public._campaign_audit(
    p_admin, 'DISTRIBUTION_APPLIED', 'campaign', p_campaign,
    jsonb_build_object('applied', v_n),
    jsonb_build_object('proposal', p_proposal, 'applied_items_count', v_n)
  );
  RETURN jsonb_build_object('applied', v_n);
END;
$$;

REVOKE ALL ON FUNCTION public.admin_apply_distribution(UUID, JSONB, UUID, JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_apply_distribution(UUID, JSONB, UUID, JSONB) TO service_role;
