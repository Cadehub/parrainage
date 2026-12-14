-- Migration 017 : Permettre l'application de la répartition depuis l'état OPEN/CLOSED/RESOLUTION/VALIDATION,
-- optimiser les déclencheurs lors de la répartition par lots et exposer les indicateurs réels < 5 / >= 5 par famille.

CREATE OR REPLACE FUNCTION public.admin_apply_distribution(
  p_campaign uuid,
  p_items jsonb,
  p_admin uuid,
  p_proposal jsonb DEFAULT NULL::jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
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
  IF NOT FOUND OR v_c.status NOT IN ('OPEN', 'CLOSED', 'RESOLUTION', 'VALIDATION') THEN
    RAISE EXCEPTION 'La répartition ne peut pas être appliquée dans l''état %.', coalesce(v_c.status, 'INCONNU');
  END IF;

  PERFORM set_config('app.skip_assignment_sync', '1', true);

  FOR v_item IN SELECT * FROM jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) LOOP
    v_f := (v_item ->> 'filleul_id')::uuid;
    v_e := (v_item ->> 'eligible_parrain_id')::uuid;
    v_edit := coalesce((v_item ->> 'edited')::boolean, false);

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

    PERFORM public._sync_campaign_alloc_to_live_assignment(
      p_campaign, v_f, v_e, 'Répartition automatique des filleuls restants', p_admin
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

  PERFORM set_config('app.skip_assignment_sync', '0', true);

  PERFORM public._campaign_audit(
    p_admin, 'DISTRIBUTION_APPLIED', 'campaign', p_campaign,
    jsonb_build_object('applied', v_n),
    jsonb_build_object('proposal', p_proposal, 'applied_items_count', v_n)
  );
  RETURN jsonb_build_object('applied', v_n);
END;
$function$;

CREATE OR REPLACE FUNCTION public.campaign_auto_distribute_remaining(
  p_campaign uuid,
  p_admin uuid DEFAULT NULL::uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_c         public.selection_campaigns%ROWTYPE;
  v_fam       TEXT;
  v_p_id      UUID;
  v_p_cnt     INTEGER;
  v_f_id      UUID;
  v_placed    INTEGER := 0;
  v_gi_cnt    INTEGER := 0;
  v_grt_cnt   INTEGER := 0;
  v_reason    TEXT;
  v_hist_act  TEXT;
  v_phase     INTEGER;
BEGIN
  SELECT * INTO v_c FROM public.selection_campaigns WHERE id = p_campaign FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Campagne introuvable.';
  END IF;

  PERFORM set_config('app.skip_assignment_sync', '1', true);

  FOREACH v_fam IN ARRAY ARRAY['GI', 'GRT'] LOOP
    LOOP
      SELECT f.id INTO v_f_id
      FROM public.participants f
      WHERE f.role = 'FILLEUL'
        AND COALESCE(
          f.family,
          CASE
            WHEN upper(coalesce(f.filiere, '')) LIKE 'GRT%' THEN 'GRT'
            WHEN upper(coalesce(f.filiere, '')) LIKE 'GI%' THEN 'GI'
            ELSE NULL
          END
        ) = v_fam
        AND NOT EXISTS (
          SELECT 1 FROM public.campaign_allocations a
          WHERE a.campaign_id = p_campaign
            AND a.filleul_id = f.id
            AND a.status IN ('RESERVED', 'VALIDATED')
        )
      ORDER BY random()
      LIMIT 1;

      EXIT WHEN v_f_id IS NULL;

      SELECT ep.id, count(a.id)::int INTO v_p_id, v_p_cnt
      FROM public.eligible_parrains ep
      LEFT JOIN public.campaign_allocations a
        ON a.eligible_parrain_id = ep.id
       AND a.campaign_id = p_campaign
       AND a.status IN ('RESERVED', 'VALIDATED')
      WHERE ep.campaign_id = p_campaign
        AND ep.status = 'ACTIVE'
        AND ep.family = v_fam
      GROUP BY ep.id
      ORDER BY count(a.id) ASC, random()
      LIMIT 1;

      EXIT WHEN v_p_id IS NULL;

      IF v_p_cnt < 5 THEN
        v_phase := 1;
        v_reason := 'Complément automatique prioritaire jusqu''à 5 filleuls (' || v_fam || ')';
        v_hist_act := 'AUTO_ALLOCATED';
      ELSE
        v_phase := 2;
        v_reason := 'Attribution automatique du surplus (+1 équilibré ' || v_fam || ')';
        v_hist_act := 'AUTO_ALLOCATED';
      END IF;

      INSERT INTO public.campaign_allocations (
        campaign_id, filleul_id, eligible_parrain_id, source, status, created_by, reason
      ) VALUES (
        p_campaign, v_f_id, v_p_id, 'AUTO_PROPOSAL', 'RESERVED', p_admin, v_reason
      );

      PERFORM public._sync_campaign_alloc_to_live_assignment(
        p_campaign, v_f_id, v_p_id, v_reason, p_admin
      );
      PERFORM public._campaign_hist(
        p_campaign, v_f_id, NULL, v_p_id, v_hist_act, v_reason, p_admin
      );
      PERFORM public.log_parrain_activity(
        p_campaign, v_p_id, v_f_id, p_admin, v_fam,
        'AUTO_DISTRIBUTED', jsonb_build_object('phase', v_phase, 'previous_count', v_p_cnt)
      );

      v_placed := v_placed + 1;
      IF v_fam = 'GI' THEN
        v_gi_cnt := v_gi_cnt + 1;
      ELSE
        v_grt_cnt := v_grt_cnt + 1;
      END IF;
    END LOOP;
  END LOOP;

  PERFORM set_config('app.skip_assignment_sync', '0', true);

  PERFORM public._campaign_audit(
    p_admin, 'CAMPAIGN_AUTO_DISTRIBUTED', 'campaign', p_campaign,
    jsonb_build_object('placed_total', v_placed, 'gi', v_gi_cnt, 'grt', v_grt_cnt), NULL
  );

  RETURN jsonb_build_object('placed_total', v_placed, 'gi', v_gi_cnt, 'grt', v_grt_cnt);
END;
$function$;

CREATE OR REPLACE FUNCTION public.campaign_overview(p_campaign uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_fam         TEXT;
  v_res         JSONB := '{}'::jsonb;
  v_p           INTEGER;
  v_f           INTEGER;
  v_sub         INTEGER;
  v_alloc       INTEGER;
  v_zero        INTEGER;
  v_full        INTEGER;
  v_under_five  INTEGER;
  v_eff_f       INTEGER;
  v_cross_in    INTEGER;
  v_cross_out   INTEGER;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.selection_campaigns WHERE id = p_campaign) THEN
    RETURN NULL;
  END IF;

  FOREACH v_fam IN ARRAY ARRAY['GI', 'GRT'] LOOP
    SELECT count(*) INTO v_p
    FROM public.eligible_parrains
    WHERE campaign_id = p_campaign AND status = 'ACTIVE' AND family = v_fam;

    SELECT count(*) INTO v_f
    FROM public.participants
    WHERE role = 'FILLEUL' AND family = v_fam;

    SELECT count(*) INTO v_sub
    FROM public.parrain_submissions s
    JOIN public.eligible_parrains e ON e.id = s.eligible_parrain_id AND e.status = 'ACTIVE'
    WHERE s.campaign_id = p_campaign AND e.family = v_fam;

    SELECT count(*) INTO v_alloc
    FROM public.campaign_allocations a
    JOIN public.participants f ON f.id = a.filleul_id
    WHERE a.campaign_id = p_campaign AND a.status IN ('RESERVED', 'VALIDATED') AND f.family = v_fam;

    SELECT count(*) INTO v_cross_in
    FROM public.campaign_allocations a
    JOIN public.eligible_parrains e ON e.id = a.eligible_parrain_id AND e.status = 'ACTIVE' AND e.family = v_fam
    JOIN public.participants f ON f.id = a.filleul_id
    WHERE a.campaign_id = p_campaign AND a.status IN ('RESERVED', 'VALIDATED') AND f.family IS DISTINCT FROM v_fam;

    SELECT count(*) INTO v_cross_out
    FROM public.campaign_allocations a
    JOIN public.eligible_parrains e ON e.id = a.eligible_parrain_id AND e.status = 'ACTIVE' AND e.family <> v_fam
    JOIN public.participants f ON f.id = a.filleul_id
    WHERE a.campaign_id = p_campaign AND a.status IN ('RESERVED', 'VALIDATED') AND f.family = v_fam;

    v_eff_f := GREATEST(v_f - v_cross_out + v_cross_in, 0);

    SELECT
      count(*) FILTER (WHERE cnt = 0),
      count(*) FILTER (WHERE cnt >= 5),
      count(*) FILTER (WHERE cnt < 5)
    INTO v_zero, v_full, v_under_five
    FROM (
      SELECT e.id, count(a.id) AS cnt
      FROM public.eligible_parrains e
      LEFT JOIN public.campaign_allocations a
        ON a.eligible_parrain_id = e.id
       AND a.campaign_id = p_campaign
       AND a.status IN ('RESERVED', 'VALIDATED')
      WHERE e.campaign_id = p_campaign AND e.status = 'ACTIVE' AND e.family = v_fam
      GROUP BY e.id
    ) counts;

    v_res := v_res || jsonb_build_object(
      v_fam,
      jsonb_build_object(
        'parrains_total', v_p,
        'filleuls_total', v_f,
        'effective_filleuls', v_eff_f,
        'parrains_submitted', v_sub,
        'parrains_not_participated', GREATEST(v_p - v_sub, 0),
        'filleuls_selected', v_alloc,
        'filleuls_unallocated', GREATEST(v_f - v_alloc, 0),
        'conflicts', 0,
        'parrains_zero', COALESCE(v_zero, 0),
        'parrains_full', COALESCE(v_full, 0),
        'parrains_under_five', COALESCE(v_under_five, 0),
        'deficit_for_5', GREATEST(v_p * 5 - v_eff_f, 0),
        'allocations_to_validate', v_alloc,
        'max_per_parrain', NULL,
        'min_parrains_needed', CASE WHEN v_f > 0 THEN 1 ELSE 0 END,
        'feasible', (v_p > 0 OR v_f = 0)
      )
    );
  END LOOP;

  RETURN v_res;
END;
$function$;
