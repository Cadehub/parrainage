-- ============================================================================
-- Migration 008 : Capacité spécifique pour GRT (7 filleuls max par parrain GRT
--                 afin de couvrir les 224 filleuls avec les 34 parrains GRT ;
--                 GI reste strictement à 5 filleuls max par parrain)
-- ============================================================================

ALTER TABLE public.selection_campaigns
  ADD COLUMN IF NOT EXISTS grt_max_filleuls_per_parrain INTEGER NOT NULL DEFAULT 7
    CHECK (grt_max_filleuls_per_parrain BETWEEN 1 AND 20);

CREATE OR REPLACE FUNCTION public.trg_validate_parrain_preference()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  v_el public.eligible_parrains%ROWTYPE; v_c public.selection_campaigns%ROWTYPE; v_f public.participants%ROWTYPE;
  v_count INTEGER; v_max INTEGER;
BEGIN
  SELECT * INTO v_el FROM public.eligible_parrains WHERE id = NEW.eligible_parrain_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Parrain autorisé introuvable.'; END IF;
  IF NEW.campaign_id <> v_el.campaign_id THEN RAISE EXCEPTION 'Campagne incohérente pour ce parrain.'; END IF;
  SELECT * INTO v_c FROM public.selection_campaigns WHERE id = NEW.campaign_id;
  IF v_c.status = 'FINALIZED' THEN RAISE EXCEPTION 'La campagne est finalisée : les choix ne sont plus modifiables.'; END IF;
  SELECT * INTO v_f FROM public.participants WHERE id = NEW.filleul_id;
  IF NOT FOUND OR v_f.role <> 'FILLEUL' THEN RAISE EXCEPTION 'Le participant sélectionné n''est pas un filleul de la liste officielle.'; END IF;
  IF v_f.family IS DISTINCT FROM v_el.family THEN
    RAISE EXCEPTION 'Un parrain % ne peut choisir que des filleuls % (famille de filière différente).', v_el.family, v_el.family;
  END IF;
  v_max := CASE WHEN v_el.family = 'GRT' THEN v_c.grt_max_filleuls_per_parrain ELSE v_c.max_filleuls_per_parrain END;
  IF NEW.status IN ('ACTIVE','RETAINED') THEN
    IF v_el.status <> 'ACTIVE' THEN RAISE EXCEPTION 'Ce parrain n''est plus autorisé dans la campagne.'; END IF;
    SELECT count(*) INTO v_count FROM public.parrain_preferences
      WHERE eligible_parrain_id = NEW.eligible_parrain_id AND status IN ('ACTIVE','RETAINED') AND id <> NEW.id;
    IF v_count >= v_max THEN RAISE EXCEPTION 'Maximum % filleuls par parrain atteint.', v_max; END IF;
  END IF;
  RETURN NEW;
END; $$;

CREATE OR REPLACE FUNCTION public.trg_validate_campaign_allocation()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  v_el public.eligible_parrains%ROWTYPE; v_c public.selection_campaigns%ROWTYPE; v_f public.participants%ROWTYPE; v_pp public.participants%ROWTYPE;
  v_count INTEGER; v_max INTEGER;
BEGIN
  IF NEW.status = 'RELEASED' THEN RETURN NEW; END IF;
  SELECT * INTO v_el FROM public.eligible_parrains WHERE id = NEW.eligible_parrain_id FOR UPDATE;
  IF NOT FOUND OR v_el.status <> 'ACTIVE' THEN RAISE EXCEPTION 'Parrain autorisé introuvable ou retiré de la campagne.'; END IF;
  IF NEW.campaign_id <> v_el.campaign_id THEN RAISE EXCEPTION 'Campagne incohérente pour ce parrain.'; END IF;
  SELECT * INTO v_c FROM public.selection_campaigns WHERE id = NEW.campaign_id;
  IF v_c.status = 'FINALIZED' THEN RAISE EXCEPTION 'La campagne est finalisée : toute modification passe par l''administration (réattribution).'; END IF;
  SELECT * INTO v_f FROM public.participants WHERE id = NEW.filleul_id;
  IF NOT FOUND OR v_f.role <> 'FILLEUL' THEN RAISE EXCEPTION 'Le participant attribué n''est pas un filleul.'; END IF;
  IF v_f.family IS DISTINCT FROM v_el.family THEN RAISE EXCEPTION 'Interdit de mélanger les filières : parrain % / filleul %.', v_el.family, coalesce(v_f.family, 'inconnue'); END IF;
  SELECT * INTO v_pp FROM public.participants WHERE id = v_el.participant_id;
  IF v_pp.id = v_f.id THEN RAISE EXCEPTION 'Auto-attribution interdite.'; END IF;
  v_max := CASE WHEN v_el.family = 'GRT' THEN v_c.grt_max_filleuls_per_parrain ELSE v_c.max_filleuls_per_parrain END;
  SELECT count(*) INTO v_count FROM public.campaign_allocations WHERE eligible_parrain_id = NEW.eligible_parrain_id AND status IN ('RESERVED', 'VALIDATED') AND id <> NEW.id;
  IF v_count >= v_max THEN RAISE EXCEPTION 'Maximum % filleuls par parrain atteint (attribution refusée).', v_max; END IF;
  RETURN NEW;
END; $$;

CREATE OR REPLACE FUNCTION public.trg_enforce_assignment_rules()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path = public AS $$
DECLARE v_pf public.participants%ROWTYPE; v_ff public.participants%ROWTYPE; v_count INTEGER; v_max INTEGER;
BEGIN
  IF NEW.status <> 'ACTIVE' OR NEW.parrain_id IS NULL THEN RETURN NEW; END IF;
  SELECT * INTO v_pf FROM public.participants WHERE id = NEW.parrain_id FOR UPDATE;
  SELECT * INTO v_ff FROM public.participants WHERE id = NEW.filleul_id;
  IF v_pf.family IS NOT NULL AND v_ff.family IS NOT NULL AND v_pf.family <> v_ff.family THEN
    RAISE EXCEPTION 'Interdit de mélanger les filières (parrain % / filleul %).', v_pf.family, v_ff.family;
  END IF;
  v_max := CASE WHEN v_pf.family = 'GRT' THEN 7 ELSE 5 END;
  SELECT count(*) INTO v_count FROM public.assignments WHERE parrain_id = NEW.parrain_id AND status = 'ACTIVE' AND id <> NEW.id;
  IF v_count >= v_max THEN RAISE EXCEPTION 'Un parrain % ne peut pas avoir plus de % filleuls actifs.', coalesce(v_pf.family, ''), v_max; END IF;
  RETURN NEW;
END; $$;

CREATE OR REPLACE FUNCTION public.parrain_save_selection(p_eligible UUID, p_filleul_ids UUID[])
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_el public.eligible_parrains%ROWTYPE; v_c public.selection_campaigns%ROWTYPE; v_f public.participants%ROWTYPE;
  v_ids UUID[]; v_existing UUID[]; v_id UUID; v_rank INTEGER := 0; v_had_sub BOOLEAN := false; v_max INTEGER;
BEGIN
  SELECT * INTO v_el FROM public.eligible_parrains WHERE id = p_eligible FOR UPDATE;
  IF NOT FOUND OR v_el.status <> 'ACTIVE' THEN RAISE EXCEPTION 'Parrain non autorisé.'; END IF;
  SELECT * INTO v_c FROM public.selection_campaigns WHERE id = v_el.campaign_id;
  IF NOT (v_c.status = 'OPEN' OR (v_c.status = 'RESOLUTION' AND v_el.can_complete)) THEN
    RAISE EXCEPTION 'La campagne n''accepte plus de modification de votre sélection.';
  END IF;
  v_max := CASE WHEN v_el.family = 'GRT' THEN v_c.grt_max_filleuls_per_parrain ELSE v_c.max_filleuls_per_parrain END;
  SELECT coalesce(array_agg(x ORDER BY o), '{}') INTO v_ids
  FROM (SELECT t.x AS x, min(t.o) AS o FROM unnest(coalesce(p_filleul_ids, '{}')) WITH ORDINALITY AS t(x, o) GROUP BY t.x) s;
  IF coalesce(array_length(v_ids, 1), 0) < 1 THEN RAISE EXCEPTION 'Sélectionnez au moins un filleul.'; END IF;
  IF coalesce(array_length(v_ids, 1), 0) > v_max THEN
    RAISE EXCEPTION 'Vous ne pouvez pas sélectionner plus de % filleuls.', v_max;
  END IF;
  SELECT EXISTS (SELECT 1 FROM public.parrain_submissions WHERE eligible_parrain_id = p_eligible) INTO v_had_sub;
  SELECT coalesce(array_agg(filleul_id), '{}') INTO v_existing FROM public.campaign_allocations
  WHERE campaign_id = v_el.campaign_id AND eligible_parrain_id = p_eligible AND status IN ('RESERVED', 'VALIDATED');
  IF EXISTS (SELECT 1 FROM public.campaign_allocations WHERE campaign_id = v_el.campaign_id AND eligible_parrain_id = p_eligible AND status = 'VALIDATED' AND NOT (filleul_id = ANY (v_ids))) THEN
    RAISE EXCEPTION 'Un filleul déjà validé par l''administration ne peut pas être retiré.';
  END IF;
  FOR v_id IN SELECT filleul_id FROM public.campaign_allocations WHERE campaign_id = v_el.campaign_id AND eligible_parrain_id = p_eligible AND status = 'RESERVED' AND NOT (filleul_id = ANY (v_ids)) LOOP
    UPDATE public.campaign_allocations SET status = 'RELEASED', released_at = now(), reason = 'Retiré par le parrain'
    WHERE campaign_id = v_el.campaign_id AND eligible_parrain_id = p_eligible AND filleul_id = v_id AND status = 'RESERVED';
    PERFORM public.log_parrain_activity(v_el.campaign_id, p_eligible, v_id, NULL, v_el.family, 'FILLEUL_REMOVED', jsonb_build_object('source', 'PARRAIN'));
  END LOOP;
  FOREACH v_id IN ARRAY v_ids LOOP
    SELECT * INTO v_f FROM public.participants WHERE id = v_id;
    IF NOT FOUND OR v_f.role <> 'FILLEUL' THEN RAISE EXCEPTION 'Étudiant non éligible comme filleul.'; END IF;
    IF v_f.family IS DISTINCT FROM v_el.family THEN RAISE EXCEPTION 'Vous ne pouvez choisir que des filleuls de la filière %.', v_el.family; END IF;
    IF NOT (v_id = ANY (v_existing)) THEN
      BEGIN
        INSERT INTO public.campaign_allocations (campaign_id, filleul_id, eligible_parrain_id, source, status, reason)
        VALUES (v_el.campaign_id, v_id, p_eligible, 'PARRAIN_CHOICE', 'RESERVED', 'Réservé par le parrain');
      EXCEPTION WHEN unique_violation THEN
        RAISE EXCEPTION 'Ce filleul vient d''être sélectionné par un autre parrain. Veuillez choisir un autre étudiant.';
      END;
      PERFORM public.log_parrain_activity(v_el.campaign_id, p_eligible, v_id, NULL, v_el.family, 'FILLEUL_SELECTED', jsonb_build_object('filleul_name', v_f.full_name));
    END IF;
  END LOOP;
  UPDATE public.parrain_preferences SET status = 'WITHDRAWN' WHERE eligible_parrain_id = p_eligible AND status IN ('ACTIVE', 'RETAINED') AND NOT (filleul_id = ANY (v_ids));
  FOREACH v_id IN ARRAY v_ids LOOP
    v_rank := v_rank + 1;
    INSERT INTO public.parrain_preferences (campaign_id, eligible_parrain_id, filleul_id, rank, status)
    VALUES (v_el.campaign_id, p_eligible, v_id, LEAST(v_rank, 5), 'RETAINED')
    ON CONFLICT (campaign_id, eligible_parrain_id, filleul_id) DO UPDATE SET status = 'RETAINED', rank = EXCLUDED.rank;
  END LOOP;
  INSERT INTO public.parrain_submissions (eligible_parrain_id, campaign_id) VALUES (p_eligible, v_el.campaign_id)
  ON CONFLICT (eligible_parrain_id) DO UPDATE SET submitted_at = now(), updated_at = now(), submit_count = public.parrain_submissions.submit_count + 1;
  PERFORM public.log_parrain_activity(v_el.campaign_id, p_eligible, NULL, NULL, v_el.family, CASE WHEN v_had_sub THEN 'SELECTION_MODIFIED' ELSE 'SELECTION_CONFIRMED' END, jsonb_build_object('count', coalesce(array_length(v_ids, 1), 0)));
  RETURN jsonb_build_object('reserved', coalesce(array_length(v_ids, 1), 0));
END; $$;

CREATE OR REPLACE FUNCTION public.campaign_auto_distribute_remaining(p_campaign UUID, p_admin UUID DEFAULT NULL)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_c public.selection_campaigns%ROWTYPE; v_fam TEXT; v_fam_max INTEGER; v_p_id UUID; v_f_id UUID; v_cnt INTEGER; v_placed INTEGER := 0; v_gi_cnt INTEGER := 0; v_grt_cnt INTEGER := 0;
BEGIN
  SELECT * INTO v_c FROM public.selection_campaigns WHERE id = p_campaign FOR UPDATE;
  IF NOT FOUND OR v_c.status = 'FINALIZED' THEN RAISE EXCEPTION 'Campagne introuvable ou déjà finalisée.'; END IF;
  FOREACH v_fam IN ARRAY ARRAY['GI', 'GRT'] LOOP
    v_fam_max := CASE WHEN v_fam = 'GRT' THEN v_c.grt_max_filleuls_per_parrain ELSE v_c.max_filleuls_per_parrain END;
    FOR v_p_id IN
      SELECT ep.id FROM public.eligible_parrains ep JOIN public.participants p ON p.id = ep.participant_id
      WHERE ep.campaign_id = p_campaign AND ep.status = 'ACTIVE' AND ep.family = v_fam
        AND NOT EXISTS (SELECT 1 FROM public.campaign_allocations a WHERE a.campaign_id = p_campaign AND a.eligible_parrain_id = ep.id AND a.status IN ('RESERVED', 'VALIDATED'))
      ORDER BY coalesce(p.full_name, '') ASC, ep.id ASC
    LOOP
      SELECT f.id INTO v_f_id FROM public.participants f
      WHERE f.role = 'FILLEUL' AND f.family = v_fam
        AND NOT EXISTS (SELECT 1 FROM public.campaign_allocations a WHERE a.campaign_id = p_campaign AND a.filleul_id = f.id AND a.status IN ('RESERVED', 'VALIDATED'))
      ORDER BY coalesce(f.full_name, '') ASC, f.id ASC LIMIT 1;
      EXIT WHEN v_f_id IS NULL;
      INSERT INTO public.campaign_allocations (campaign_id, filleul_id, eligible_parrain_id, source, status, created_by, reason)
      VALUES (p_campaign, v_f_id, v_p_id, 'AUTO_PROPOSAL', 'RESERVED', p_admin, 'Répartition automatique (priorité parrain sans filleul)');
      PERFORM public._campaign_hist(p_campaign, v_f_id, NULL, v_p_id, 'AUTO_ALLOCATED', 'Répartition automatique (priorité parrain sans filleul)', p_admin);
      PERFORM public.log_parrain_activity(p_campaign, v_p_id, v_f_id, p_admin, v_fam, 'AUTO_DISTRIBUTED', jsonb_build_object('phase', 1));
      v_placed := v_placed + 1; IF v_fam = 'GI' THEN v_gi_cnt := v_gi_cnt + 1; ELSE v_grt_cnt := v_grt_cnt + 1; END IF;
    END LOOP;
    LOOP
      SELECT f.id INTO v_f_id FROM public.participants f
      WHERE f.role = 'FILLEUL' AND f.family = v_fam
        AND NOT EXISTS (SELECT 1 FROM public.campaign_allocations a WHERE a.campaign_id = p_campaign AND a.filleul_id = f.id AND a.status IN ('RESERVED', 'VALIDATED'))
      ORDER BY coalesce(f.full_name, '') ASC, f.id ASC LIMIT 1;
      EXIT WHEN v_f_id IS NULL;
      SELECT ep.id, count(a.id)::int INTO v_p_id, v_cnt
      FROM public.eligible_parrains ep JOIN public.participants p ON p.id = ep.participant_id
      LEFT JOIN public.campaign_allocations a ON a.eligible_parrain_id = ep.id AND a.campaign_id = p_campaign AND a.status IN ('RESERVED', 'VALIDATED')
      WHERE ep.campaign_id = p_campaign AND ep.status = 'ACTIVE' AND ep.family = v_fam
      GROUP BY ep.id, p.full_name HAVING count(a.id) < v_fam_max
      ORDER BY count(a.id) ASC, coalesce(p.full_name, '') ASC, ep.id ASC LIMIT 1;
      EXIT WHEN v_p_id IS NULL;
      INSERT INTO public.campaign_allocations (campaign_id, filleul_id, eligible_parrain_id, source, status, created_by, reason)
      VALUES (p_campaign, v_f_id, v_p_id, 'AUTO_PROPOSAL', 'RESERVED', p_admin, 'Répartition automatique équilibrée');
      PERFORM public._campaign_hist(p_campaign, v_f_id, NULL, v_p_id, 'AUTO_ALLOCATED', 'Répartition automatique équilibrée', p_admin);
      PERFORM public.log_parrain_activity(p_campaign, v_p_id, v_f_id, p_admin, v_fam, 'AUTO_DISTRIBUTED', jsonb_build_object('phase', 2));
      v_placed := v_placed + 1; IF v_fam = 'GI' THEN v_gi_cnt := v_gi_cnt + 1; ELSE v_grt_cnt := v_grt_cnt + 1; END IF;
    END LOOP;
  END LOOP;
  PERFORM public._campaign_audit(p_admin, 'CAMPAIGN_AUTO_DISTRIBUTED', 'campaign', p_campaign, jsonb_build_object('placed_total', v_placed, 'gi', v_gi_cnt, 'grt', v_grt_cnt), NULL);
  RETURN jsonb_build_object('placed_total', v_placed, 'gi', v_gi_cnt, 'grt', v_grt_cnt);
END; $$;

CREATE OR REPLACE FUNCTION public.campaign_overview(p_campaign UUID)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE v_gi_max INTEGER; v_grt_max INTEGER; v_max INTEGER; v_fam TEXT; v_res JSONB := '{}'::jsonb; v_p INTEGER; v_f INTEGER; v_sub INTEGER; v_alloc INTEGER; v_zero INTEGER; v_full INTEGER;
BEGIN
  SELECT max_filleuls_per_parrain, grt_max_filleuls_per_parrain INTO v_gi_max, v_grt_max FROM public.selection_campaigns WHERE id = p_campaign;
  IF NOT FOUND THEN RETURN NULL; END IF;
  FOREACH v_fam IN ARRAY ARRAY['GI','GRT'] LOOP
    v_max := CASE WHEN v_fam = 'GRT' THEN v_grt_max ELSE v_gi_max END;
    SELECT count(*) INTO v_p FROM public.eligible_parrains WHERE campaign_id = p_campaign AND status = 'ACTIVE' AND family = v_fam;
    SELECT count(*) INTO v_f FROM public.participants WHERE role = 'FILLEUL' AND family = v_fam;
    SELECT count(*) INTO v_sub FROM public.parrain_submissions s JOIN public.eligible_parrains e ON e.id = s.eligible_parrain_id AND e.status = 'ACTIVE' WHERE s.campaign_id = p_campaign AND e.family = v_fam;
    SELECT count(*) INTO v_alloc FROM public.campaign_allocations a JOIN public.eligible_parrains e ON e.id = a.eligible_parrain_id WHERE a.campaign_id = p_campaign AND a.status IN ('RESERVED', 'VALIDATED') AND e.family = v_fam;
    SELECT count(*) INTO v_zero FROM public.eligible_parrains e WHERE e.campaign_id = p_campaign AND e.status = 'ACTIVE' AND e.family = v_fam AND NOT EXISTS (SELECT 1 FROM public.campaign_allocations a WHERE a.eligible_parrain_id = e.id AND a.status IN ('RESERVED', 'VALIDATED'));
    SELECT count(*) INTO v_full FROM public.eligible_parrains e WHERE e.campaign_id = p_campaign AND e.status = 'ACTIVE' AND e.family = v_fam AND (SELECT count(*) FROM public.campaign_allocations a WHERE a.eligible_parrain_id = e.id AND a.status IN ('RESERVED', 'VALIDATED')) >= v_max;
    v_res := v_res || jsonb_build_object(v_fam, jsonb_build_object('parrains_total', v_p, 'filleuls_total', v_f, 'parrains_submitted', v_sub, 'parrains_not_participated', v_p - v_sub, 'filleuls_selected', v_alloc, 'filleuls_unallocated', v_f - v_alloc, 'conflicts', 0, 'parrains_zero', v_zero, 'parrains_full', v_full, 'allocations_to_validate', v_alloc, 'max_per_parrain', v_max, 'min_parrains_needed', CASE WHEN v_f = 0 THEN 0 ELSE ceil(v_f::numeric / v_max)::int END, 'feasible', (v_p <= v_f AND v_f <= v_max * v_p)));
  END LOOP;
  RETURN v_res;
END; $$;

CREATE OR REPLACE FUNCTION public.campaign_validation_report(p_campaign UUID)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE v_gi_max INTEGER; v_grt_max INTEGER; v_max INTEGER; v_fam TEXT; v_p INTEGER; v_f INTEGER; v_alloc INTEGER; v_zero INTEGER; v_over INTEGER; v_unalloc INTEGER; v_errs JSONB; v_all JSONB := '[]'::jsonb; v_fams JSONB := '{}'::jsonb;
BEGIN
  SELECT max_filleuls_per_parrain, grt_max_filleuls_per_parrain INTO v_gi_max, v_grt_max FROM public.selection_campaigns WHERE id = p_campaign;
  IF NOT FOUND THEN RETURN NULL; END IF;
  FOREACH v_fam IN ARRAY ARRAY['GI','GRT'] LOOP
    v_max := CASE WHEN v_fam = 'GRT' THEN v_grt_max ELSE v_gi_max END;
    v_errs := '[]'::jsonb;
    SELECT count(*) INTO v_p FROM public.eligible_parrains WHERE campaign_id = p_campaign AND status = 'ACTIVE' AND family = v_fam;
    SELECT count(*) INTO v_f FROM public.participants WHERE role = 'FILLEUL' AND family = v_fam;
    SELECT count(*) INTO v_alloc FROM public.campaign_allocations a JOIN public.participants f ON f.id = a.filleul_id WHERE a.campaign_id = p_campaign AND a.status IN ('RESERVED', 'VALIDATED') AND f.family = v_fam;
    SELECT count(*) INTO v_zero FROM public.eligible_parrains e WHERE e.campaign_id = p_campaign AND e.status = 'ACTIVE' AND e.family = v_fam AND NOT EXISTS (SELECT 1 FROM public.campaign_allocations a WHERE a.eligible_parrain_id = e.id AND a.status IN ('RESERVED', 'VALIDATED'));
    SELECT count(*) INTO v_over FROM public.eligible_parrains e WHERE e.campaign_id = p_campaign AND e.status = 'ACTIVE' AND e.family = v_fam AND (SELECT count(*) FROM public.campaign_allocations a WHERE a.eligible_parrain_id = e.id AND a.status IN ('RESERVED', 'VALIDATED')) > v_max;
    v_unalloc := v_f - v_alloc;
    IF NOT (v_p = 0 AND v_f = 0) THEN
      IF v_p = 0 THEN v_errs := v_errs || to_jsonb(format('%s : aucun parrain autorisé alors que %s filleul(s) existent.', v_fam, v_f));
      ELSIF v_f < v_p THEN v_errs := v_errs || to_jsonb(format('%s : impossible de donner au moins un filleul à chaque parrain — %s parrains autorisés pour seulement %s filleuls (P ≤ F non respecté, il manque %s filleul(s)).', v_fam, v_p, v_f, v_p - v_f)); END IF;
      IF v_p > 0 AND v_f > v_max * v_p THEN v_errs := v_errs || to_jsonb(format('%s : impossible de placer tous les filleuls avec un maximum de %s par parrain — %s filleuls pour %s parrains (F ≤ %s×P non respecté).', v_fam, v_max, v_f, v_p, v_max)); END IF;
      IF v_zero > 0 THEN v_errs := v_errs || to_jsonb(format('%s : %s parrain(s) sans aucun filleul.', v_fam, v_zero)); END IF;
      IF v_over > 0 THEN v_errs := v_errs || to_jsonb(format('%s : %s parrain(s) dépassent %s filleuls.', v_fam, v_over, v_max)); END IF;
      IF v_unalloc > 0 THEN v_errs := v_errs || to_jsonb(format('%s : %s filleul(s) restent sans parrain.', v_fam, v_unalloc)); END IF;
    END IF;
    v_fams := v_fams || jsonb_build_object(v_fam, jsonb_build_object('parrains', v_p, 'filleuls', v_f, 'allocated', v_alloc, 'parrains_zero', v_zero, 'parrains_over_cap', v_over, 'unallocated', v_unalloc, 'max_per_parrain', v_max, 'feasible', (v_p <= v_f AND v_f <= v_max * v_p), 'errors', v_errs));
    v_all := v_all || v_errs;
  END LOOP;
  RETURN jsonb_build_object('ready', jsonb_array_length(v_all) = 0, 'errors', v_all, 'families', v_fams);
END; $$;
