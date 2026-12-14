-- ============================================================================
-- Migration 010 : Sélection unique (non modifiable après soumission)
--                 et plafond strict de 5 dans le formulaire parrain
-- ============================================================================

CREATE OR REPLACE FUNCTION public.parrain_save_selection(p_eligible UUID, p_filleul_ids UUID[])
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_el       public.eligible_parrains%ROWTYPE;
  v_c        public.selection_campaigns%ROWTYPE;
  v_f        public.participants%ROWTYPE;
  v_ids      UUID[];
  v_id       UUID;
  v_rank     INTEGER := 0;
  v_form_max INTEGER := 5;
BEGIN
  SELECT * INTO v_el FROM public.eligible_parrains WHERE id = p_eligible FOR UPDATE;
  IF NOT FOUND OR v_el.status <> 'ACTIVE' THEN
    RAISE EXCEPTION 'Parrain non autorisé.';
  END IF;

  SELECT * INTO v_c FROM public.selection_campaigns WHERE id = v_el.campaign_id;
  IF v_c.status <> 'OPEN' THEN
    RAISE EXCEPTION 'La campagne n''est pas ouverte aux sélections.';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.parrain_submissions WHERE eligible_parrain_id = p_eligible
  ) THEN
    RAISE EXCEPTION 'Vous avez déjà soumis votre sélection. Il n''est plus possible de la modifier.';
  END IF;

  SELECT coalesce(array_agg(x ORDER BY o), '{}') INTO v_ids
  FROM (
    SELECT t.x AS x, min(t.o) AS o
    FROM unnest(coalesce(p_filleul_ids, '{}')) WITH ORDINALITY AS t(x, o)
    GROUP BY t.x
  ) s;

  IF coalesce(array_length(v_ids, 1), 0) < 1 THEN
    RAISE EXCEPTION 'Sélectionnez au moins un filleul.';
  END IF;
  IF coalesce(array_length(v_ids, 1), 0) > v_form_max THEN
    RAISE EXCEPTION 'Vous ne pouvez pas sélectionner plus de % filleuls.', v_form_max;
  END IF;

  FOREACH v_id IN ARRAY v_ids LOOP
    SELECT * INTO v_f FROM public.participants WHERE id = v_id;
    IF NOT FOUND OR v_f.role <> 'FILLEUL' THEN
      RAISE EXCEPTION 'Étudiant non éligible comme filleul.';
    END IF;
    IF v_f.family IS DISTINCT FROM v_el.family THEN
      RAISE EXCEPTION 'Vous ne pouvez choisir que des filleuls de la filière %.', v_el.family;
    END IF;

    BEGIN
      INSERT INTO public.campaign_allocations (
        campaign_id, filleul_id, eligible_parrain_id, source, status, reason
      ) VALUES (
        v_el.campaign_id, v_id, p_eligible, 'PARRAIN_CHOICE', 'RESERVED', 'Réservé par le parrain'
      );
    EXCEPTION WHEN unique_violation THEN
      RAISE EXCEPTION 'Ce filleul vient d''être sélectionné par un autre parrain. Veuillez choisir un autre étudiant.';
    END;

    PERFORM public.log_parrain_activity(
      v_el.campaign_id, p_eligible, v_id, NULL, v_el.family, 'FILLEUL_SELECTED',
      jsonb_build_object('filleul_name', v_f.full_name)
    );
  END LOOP;

  FOREACH v_id IN ARRAY v_ids LOOP
    v_rank := v_rank + 1;
    INSERT INTO public.parrain_preferences (campaign_id, eligible_parrain_id, filleul_id, rank, status)
    VALUES (v_el.campaign_id, p_eligible, v_id, LEAST(v_rank, 5), 'RETAINED')
    ON CONFLICT (campaign_id, eligible_parrain_id, filleul_id)
    DO UPDATE SET status = 'RETAINED', rank = EXCLUDED.rank;
  END LOOP;

  INSERT INTO public.parrain_submissions (eligible_parrain_id, campaign_id)
  VALUES (p_eligible, v_el.campaign_id);

  PERFORM public.log_parrain_activity(
    v_el.campaign_id, p_eligible, NULL, NULL, v_el.family, 'SELECTION_CONFIRMED',
    jsonb_build_object('count', coalesce(array_length(v_ids, 1), 0))
  );

  RETURN jsonb_build_object('reserved', coalesce(array_length(v_ids, 1), 0));
END;
$$;
