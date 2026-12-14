-- ==============================================================================
-- Migration 013 :
-- 1. Calcul automatique de family (GI / GRT) et inscription automatique de tout
--    nouveau PARRAIN (ajouté dans Participants) dans eligible_parrains.
-- 2. Synchronisation bidirectionnelle en temps réel entre campaign_allocations
--    et public.assignments (sélections parrains, répartitions et panel admin).
-- 3. Garantie stricte d'exclusivité : un filleul choisi par un parrain est
--    immédiatement verrouillé et indisponible pour tous les autres parrains.
-- ==============================================================================

-- 1. Trigger AFTER INSERT OR UPDATE sur participants : tout PARRAIN est automatiquement
-- inscrit dans eligible_parrains pour les campagnes non finalisées
CREATE OR REPLACE FUNCTION public.trg_participants_auto_enroll_parrain()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.role = 'PARRAIN' AND NEW.family IN ('GI', 'GRT') THEN
    INSERT INTO public.eligible_parrains (campaign_id, participant_id, family, status)
    SELECT c.id, NEW.id, NEW.family, 'ACTIVE'
    FROM public.selection_campaigns c
    WHERE c.status <> 'FINALIZED'
    ON CONFLICT (campaign_id, participant_id)
    DO UPDATE SET family = EXCLUDED.family;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_participants_after_enroll_parrain ON public.participants;
CREATE TRIGGER trg_participants_after_enroll_parrain
AFTER INSERT OR UPDATE OF role, filiere ON public.participants
FOR EACH ROW
EXECUTE FUNCTION public.trg_participants_auto_enroll_parrain();

-- Rattrapage immédiat : inscrire tous les parrains existants (dont ceux ajoutés manuellement)
INSERT INTO public.eligible_parrains (campaign_id, participant_id, family, status)
SELECT c.id, p.id, p.family, 'ACTIVE'
FROM public.participants p
CROSS JOIN public.selection_campaigns c
WHERE p.role = 'PARRAIN'
  AND p.family IN ('GI', 'GRT')
  AND c.status <> 'FINALIZED'
ON CONFLICT (campaign_id, participant_id) DO NOTHING;

-- 2. Helper de synchronisation immédiate campaign_allocations -> public.assignments
CREATE OR REPLACE FUNCTION public._sync_campaign_alloc_to_live_assignment(
  p_campaign UUID,
  p_filleul UUID,
  p_eligible UUID,
  p_reason TEXT,
  p_admin UUID DEFAULT NULL
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_old_assign  public.assignments%ROWTYPE;
  v_new_assign  public.assignments%ROWTYPE;
  v_old_parrain public.participants%ROWTYPE;
  v_new_parrain public.participants%ROWTYPE;
  v_ep          public.eligible_parrains%ROWTYPE;
  v_had_old     BOOLEAN := false;
BEGIN
  SELECT * INTO v_old_assign
  FROM public.assignments
  WHERE filleul_id = p_filleul AND status = 'ACTIVE'
  FOR UPDATE;

  IF FOUND THEN
    v_had_old := true;
    IF v_old_assign.parrain_id IS NOT NULL THEN
      SELECT * INTO v_old_parrain FROM public.participants WHERE id = v_old_assign.parrain_id;
    END IF;
  END IF;

  IF p_eligible IS NULL THEN
    -- Libération : révoquer l'attribution active si elle existait
    IF v_had_old THEN
      UPDATE public.assignments
      SET status = 'REVOKED', ended_at = now(), ended_by = p_admin,
          change_reason = COALESCE(p_reason, 'Libéré dans la campagne'), updated_at = now()
      WHERE id = v_old_assign.id;

      INSERT INTO public.assignment_history (
        filleul_id, previous_assignment_id, new_assignment_id,
        previous_parrain_id, previous_parrain_name, previous_parrain_phone,
        new_parrain_id, new_parrain_name, new_parrain_phone,
        action, reason, admin_id, campaign_id
      ) VALUES (
        p_filleul, v_old_assign.id, NULL,
        v_old_assign.parrain_id, v_old_parrain.full_name,
        COALESCE(v_old_assign.parrain_phone_raw, v_old_parrain.phone),
        NULL, NULL, NULL, 'REVOKED', COALESCE(p_reason, 'Libéré dans la campagne'), p_admin, p_campaign
      );
    END IF;
    RETURN;
  END IF;

  SELECT * INTO v_ep FROM public.eligible_parrains WHERE id = p_eligible;
  IF NOT FOUND THEN RETURN; END IF;

  SELECT * INTO v_new_parrain FROM public.participants WHERE id = v_ep.participant_id;
  IF NOT FOUND THEN RETURN; END IF;

  -- Si déjà attribué à ce même parrain en actif, juste s'assurer que campaign_id est renseigné
  IF v_had_old AND v_old_assign.parrain_id = v_new_parrain.id THEN
    UPDATE public.assignments
    SET campaign_id = COALESCE(campaign_id, p_campaign), updated_at = now()
    WHERE id = v_old_assign.id;
    RETURN;
  END IF;

  IF v_had_old THEN
    UPDATE public.assignments
    SET status = 'REASSIGNED', ended_at = now(), ended_by = p_admin,
        change_reason = COALESCE(p_reason, 'Mise à jour via campagne de sélection'), updated_at = now()
    WHERE id = v_old_assign.id;
  END IF;

  -- Si ce parrain a soumis ses choix dans cette campagne, révoquer toutes ses anciennes attributions pré-campagne non retenues
  IF EXISTS (SELECT 1 FROM public.parrain_submissions WHERE eligible_parrain_id = p_eligible) THEN
    UPDATE public.assignments a
    SET status = 'REVOKED', ended_at = now(), ended_by = p_admin,
        change_reason = 'Ancienne attribution remplacée par la nouvelle sélection du parrain',
        updated_at = now()
    WHERE a.parrain_id = v_new_parrain.id
      AND a.status = 'ACTIVE'
      AND a.filleul_id <> p_filleul
      AND NOT EXISTS (
        SELECT 1 FROM public.campaign_allocations ca
        WHERE ca.campaign_id = p_campaign
          AND ca.eligible_parrain_id = p_eligible
          AND ca.filleul_id = a.filleul_id
          AND ca.status IN ('RESERVED', 'VALIDATED')
      );
  END IF;

  -- Si le parrain est encore au plafond à cause d'anciennes attributions d'une campagne précédente, libérer la plus ancienne hors campagne actuelle
  WHILE (
    SELECT count(*) FROM public.assignments
    WHERE parrain_id = v_new_parrain.id AND status = 'ACTIVE'
  ) >= (CASE WHEN v_ep.family = 'GRT' THEN 7 ELSE 5 END) LOOP
    UPDATE public.assignments
    SET status = 'REVOKED', ended_at = now(), ended_by = p_admin,
        change_reason = 'Ancienne attribution libérée pour nouvelle attribution de campagne',
        updated_at = now()
    WHERE id = (
      SELECT a.id FROM public.assignments a
      WHERE a.parrain_id = v_new_parrain.id
        AND a.status = 'ACTIVE'
        AND NOT EXISTS (
          SELECT 1 FROM public.campaign_allocations ca
          WHERE ca.campaign_id = p_campaign
            AND ca.eligible_parrain_id = p_eligible
            AND ca.filleul_id = a.filleul_id
            AND ca.status IN ('RESERVED', 'VALIDATED')
        )
      ORDER BY a.assigned_at ASC
      LIMIT 1
    );
    IF NOT FOUND THEN
      EXIT;
    END IF;
  END LOOP;

  INSERT INTO public.assignments (
    filleul_id, parrain_id, parrain_phone_raw, parrain_phone_normalized,
    matching_status, status, created_by, change_reason, campaign_id
  ) VALUES (
    p_filleul, v_new_parrain.id,
    COALESCE(v_new_parrain.phone_raw, v_new_parrain.phone),
    v_new_parrain.normalized_phone,
    'CAMPAIGN', 'ACTIVE', p_admin,
    COALESCE(p_reason, 'Sélection parrain / campagne'), p_campaign
  ) RETURNING * INTO v_new_assign;

  INSERT INTO public.assignment_history (
    filleul_id, previous_assignment_id, new_assignment_id,
    previous_parrain_id, previous_parrain_name, previous_parrain_phone,
    new_parrain_id, new_parrain_name, new_parrain_phone,
    action, reason, admin_id, campaign_id
  ) VALUES (
    p_filleul,
    CASE WHEN v_had_old THEN v_old_assign.id ELSE NULL END,
    v_new_assign.id,
    CASE WHEN v_had_old THEN v_old_assign.parrain_id ELSE NULL END,
    CASE WHEN v_had_old THEN v_old_parrain.full_name ELSE NULL END,
    CASE WHEN v_had_old THEN COALESCE(v_old_assign.parrain_phone_raw, v_old_parrain.phone) ELSE NULL END,
    v_new_parrain.id, v_new_parrain.full_name,
    COALESCE(v_new_parrain.phone_raw, v_new_parrain.phone),
    CASE WHEN v_had_old THEN 'REASSIGNED' ELSE 'CREATED' END,
    COALESCE(p_reason, 'Sélection parrain / campagne'),
    p_admin, p_campaign
  );
END;
$$;

-- 3. Mettre à jour parrain_save_selection : synchronise immédiatement public.assignments
--    et libère les anciennes attributions hors campagne de ce parrain qu'il n'a pas choisies
CREATE OR REPLACE FUNCTION public.parrain_save_selection(p_eligible UUID, p_filleul_ids UUID[])
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_el public.eligible_parrains%ROWTYPE;
  v_c public.selection_campaigns%ROWTYPE;
  v_f public.participants%ROWTYPE;
  v_old_unpicked RECORD;
  v_ids UUID[];
  v_id UUID;
  v_rank INTEGER := 0;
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

  IF EXISTS (SELECT 1 FROM public.parrain_submissions WHERE eligible_parrain_id = p_eligible) THEN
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

  -- Libérer les anciennes attributions pré-campagne de ce parrain qu'il n'a pas retenues
  FOR v_old_unpicked IN
    SELECT a.id, a.filleul_id, a.parrain_phone_raw
    FROM public.assignments a
    WHERE a.parrain_id = v_el.participant_id
      AND a.status = 'ACTIVE'
      AND NOT (a.filleul_id = ANY(v_ids))
      AND NOT EXISTS (
        SELECT 1 FROM public.campaign_allocations ca
        WHERE ca.campaign_id = v_el.campaign_id
          AND ca.filleul_id = a.filleul_id
          AND ca.status IN ('RESERVED', 'VALIDATED')
      )
  LOOP
    UPDATE public.assignments
    SET status = 'REVOKED', ended_at = now(),
        change_reason = 'Ancienne attribution remplacée par la nouvelle sélection du parrain',
        updated_at = now()
    WHERE id = v_old_unpicked.id;

    INSERT INTO public.assignment_history (
      filleul_id, previous_assignment_id, new_assignment_id,
      previous_parrain_id, action, reason, campaign_id
    ) VALUES (
      v_old_unpicked.filleul_id, v_old_unpicked.id, NULL,
      v_el.participant_id, 'REVOKED',
      'Ancienne attribution remplacée par la nouvelle sélection du parrain',
      v_el.campaign_id
    );
  END LOOP;

  -- Réserver atomiquement chaque filleul choisi (contrainte d'unicité empêche tout doublon)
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
        v_el.campaign_id, v_id, p_eligible, 'PARRAIN_CHOICE', 'RESERVED', 'Sélectionné par le parrain'
      );
    EXCEPTION WHEN unique_violation THEN
      RAISE EXCEPTION 'Ce filleul vient d''être sélectionné par un autre parrain. Veuillez choisir un autre étudiant.';
    END;

    -- Synchroniser immédiatement public.assignments pour tout le portail
    PERFORM public._sync_campaign_alloc_to_live_assignment(
      v_el.campaign_id, v_id, p_eligible, 'Choix direct du parrain', NULL
    );

    PERFORM public.log_parrain_activity(
      v_el.campaign_id, p_eligible, v_id, NULL, v_el.family,
      'FILLEUL_SELECTED', jsonb_build_object('filleul_name', v_f.full_name)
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
    v_el.campaign_id, p_eligible, NULL, NULL, v_el.family,
    'SELECTION_CONFIRMED', jsonb_build_object('count', coalesce(array_length(v_ids, 1), 0))
  );

  RETURN jsonb_build_object('reserved', coalesce(array_length(v_ids, 1), 0));
END;
$$;

-- 4. Mettre à jour admin_set_allocation et admin_apply_distribution pour aussi synchroniser assignments
CREATE OR REPLACE FUNCTION public.admin_set_allocation(
  p_campaign UUID,
  p_filleul UUID,
  p_eligible UUID,
  p_admin UUID,
  p_reason TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_c public.selection_campaigns%ROWTYPE;
  v_old public.campaign_allocations%ROWTYPE;
  v_fam TEXT;
BEGIN
  SELECT * INTO v_c FROM public.selection_campaigns WHERE id = p_campaign FOR UPDATE;
  IF NOT FOUND OR v_c.status = 'FINALIZED' THEN
    RAISE EXCEPTION 'Campagne introuvable ou déjà finalisée.';
  END IF;
  SELECT family INTO v_fam FROM public.participants WHERE id = p_filleul;
  SELECT * INTO v_old
  FROM public.campaign_allocations
  WHERE campaign_id = p_campaign AND filleul_id = p_filleul AND status IN ('RESERVED', 'VALIDATED')
  FOR UPDATE;

  IF p_eligible IS NULL THEN
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Aucune réservation ou attribution active à libérer.';
    END IF;
    UPDATE public.campaign_allocations
    SET status = 'RELEASED', released_at = now(), released_by_admin = p_admin,
        reason = coalesce(p_reason, 'Libéré par l''administration')
    WHERE id = v_old.id;

    UPDATE public.parrain_preferences
    SET status = 'NOT_RETAINED', decided_at = now(), decided_by = p_admin
    WHERE campaign_id = p_campaign AND filleul_id = p_filleul AND status IN ('ACTIVE', 'RETAINED');

    UPDATE public.eligible_parrains SET can_complete = true WHERE id = v_old.eligible_parrain_id;

    PERFORM public._sync_campaign_alloc_to_live_assignment(
      p_campaign, p_filleul, NULL, coalesce(p_reason, 'Libéré par l''administration'), p_admin
    );
    PERFORM public._campaign_hist(
      p_campaign, p_filleul, v_old.eligible_parrain_id, NULL,
      'ADMIN_UNALLOCATED', coalesce(p_reason, 'Libéré par l''administration'), p_admin
    );
    PERFORM public.log_parrain_activity(
      p_campaign, v_old.eligible_parrain_id, p_filleul, p_admin, v_fam,
      'RESERVATION_RELEASED_BY_ADMIN', jsonb_build_object('reason', p_reason)
    );
    PERFORM public._campaign_audit(
      p_admin, 'ALLOCATION_RELEASED', 'participant', p_filleul,
      jsonb_build_object('eligible_parrain_id', v_old.eligible_parrain_id),
      jsonb_build_object('reason', p_reason)
    );
    RETURN jsonb_build_object('released', true);
  END IF;

  IF FOUND THEN
    IF v_old.eligible_parrain_id = p_eligible THEN
      RETURN jsonb_build_object('changed', false);
    END IF;
    UPDATE public.campaign_allocations
    SET status = 'RELEASED', released_at = now(), released_by_admin = p_admin,
        reason = 'Réattribué par l''administration'
    WHERE id = v_old.id;

    UPDATE public.parrain_preferences
    SET status = 'NOT_RETAINED', decided_at = now(), decided_by = p_admin
    WHERE campaign_id = p_campaign AND filleul_id = p_filleul
      AND eligible_parrain_id = v_old.eligible_parrain_id
      AND status IN ('ACTIVE', 'RETAINED');
  END IF;

  INSERT INTO public.campaign_allocations (
    campaign_id, filleul_id, eligible_parrain_id, source, status, created_by, reason
  ) VALUES (
    p_campaign, p_filleul, p_eligible, 'ADMIN_MANUAL', 'RESERVED', p_admin, p_reason
  );

  PERFORM public._sync_campaign_alloc_to_live_assignment(
    p_campaign, p_filleul, p_eligible, coalesce(p_reason, 'Attribution manuelle administration'), p_admin
  );
  PERFORM public._campaign_sync_prefs(p_campaign, p_filleul, p_eligible, p_admin);
  PERFORM public._campaign_hist(
    p_campaign, p_filleul,
    CASE WHEN v_old.id IS NOT NULL THEN v_old.eligible_parrain_id ELSE NULL END,
    p_eligible, 'ADMIN_ALLOCATED', p_reason, p_admin
  );
  PERFORM public.log_parrain_activity(
    p_campaign, p_eligible, p_filleul, p_admin, v_fam,
    'ADMIN_ALLOCATED', jsonb_build_object('reason', p_reason)
  );
  PERFORM public._campaign_audit(
    p_admin, 'ALLOCATION_SET_MANUALLY', 'participant', p_filleul,
    jsonb_build_object('eligible_parrain_id', p_eligible),
    jsonb_build_object('reason', p_reason)
  );
  RETURN jsonb_build_object('changed', true);
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_apply_distribution(
  p_campaign UUID,
  p_items JSONB,
  p_admin UUID,
  p_proposal JSONB DEFAULT NULL
)
RETURNS JSONB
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

  PERFORM public._campaign_audit(
    p_admin, 'DISTRIBUTION_APPLIED', 'campaign', p_campaign,
    jsonb_build_object('applied', v_n),
    jsonb_build_object('proposal', p_proposal, 'applied_items_count', v_n)
  );
  RETURN jsonb_build_object('applied', v_n);
END;
$$;

-- 5. Synchronisation inverse : si l'admin modifie/révoque dans /admin/attributions,
--    mettre à jour campaign_allocations sur la campagne active non finalisée
CREATE OR REPLACE FUNCTION public.trg_assignments_sync_to_active_campaign()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_camp_id UUID;
  v_el_id   UUID;
  v_p_fam   TEXT;
  v_f_fam   TEXT;
BEGIN
  SELECT id INTO v_camp_id
  FROM public.selection_campaigns
  WHERE status <> 'FINALIZED'
  ORDER BY created_at DESC
  LIMIT 1;

  IF v_camp_id IS NULL THEN
    RETURN NEW;
  END IF;

  IF NEW.status = 'REVOKED' THEN
    UPDATE public.campaign_allocations
    SET status = 'RELEASED', released_at = now(), released_by_admin = NEW.ended_by,
        reason = COALESCE(NEW.change_reason, 'Révoqué depuis Attributions')
    WHERE campaign_id = v_camp_id
      AND filleul_id = NEW.filleul_id
      AND status IN ('RESERVED', 'VALIDATED');
    RETURN NEW;
  END IF;

  IF NEW.status = 'ACTIVE' AND NEW.parrain_id IS NOT NULL THEN
    SELECT family INTO v_p_fam FROM public.participants WHERE id = NEW.parrain_id;
    SELECT family INTO v_f_fam FROM public.participants WHERE id = NEW.filleul_id;
    IF v_p_fam IN ('GI', 'GRT') AND v_f_fam = v_p_fam THEN
      INSERT INTO public.eligible_parrains (campaign_id, participant_id, family, status)
      VALUES (v_camp_id, NEW.parrain_id, v_p_fam, 'ACTIVE')
      ON CONFLICT (campaign_id, participant_id) DO NOTHING;

      SELECT id INTO v_el_id
      FROM public.eligible_parrains
      WHERE campaign_id = v_camp_id AND participant_id = NEW.parrain_id;

      IF v_el_id IS NOT NULL THEN
        -- Si déjà réservé par ce même parrain, ne rien toucher (évite toute boucle)
        IF EXISTS (
          SELECT 1 FROM public.campaign_allocations
          WHERE campaign_id = v_camp_id
            AND filleul_id = NEW.filleul_id
            AND eligible_parrain_id = v_el_id
            AND status IN ('RESERVED', 'VALIDATED')
        ) THEN
          RETURN NEW;
        END IF;

        -- Libérer l'ancienne réservation éventuelle dans la campagne
        UPDATE public.campaign_allocations
        SET status = 'RELEASED', released_at = now(), released_by_admin = NEW.created_by,
            reason = 'Réattribué depuis Attributions'
        WHERE campaign_id = v_camp_id
          AND filleul_id = NEW.filleul_id
          AND status IN ('RESERVED', 'VALIDATED');

        INSERT INTO public.campaign_allocations (
          campaign_id, filleul_id, eligible_parrain_id, source, status, created_by, reason
        ) VALUES (
          v_camp_id, NEW.filleul_id, v_el_id, 'ADMIN_MANUAL', 'RESERVED', NEW.created_by,
          COALESCE(NEW.change_reason, 'Synchronisé depuis Attributions')
        );
      END IF;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_assignments_after_sync_campaign ON public.assignments;
CREATE TRIGGER trg_assignments_after_sync_campaign
AFTER INSERT OR UPDATE OF status, parrain_id ON public.assignments
FOR EACH ROW
EXECUTE FUNCTION public.trg_assignments_sync_to_active_campaign();

-- 6. Rattrapage immédiat des réservations déjà faites dans la campagne active
DO $$
DECLARE
  r RECORD;
BEGIN
  FOR r IN
    SELECT ca.campaign_id, ca.filleul_id, ca.eligible_parrain_id, ca.reason
    FROM public.campaign_allocations ca
    JOIN public.selection_campaigns sc ON sc.id = ca.campaign_id
    WHERE sc.status <> 'FINALIZED'
      AND ca.status IN ('RESERVED', 'VALIDATED')
  LOOP
    PERFORM public._sync_campaign_alloc_to_live_assignment(
      r.campaign_id, r.filleul_id, r.eligible_parrain_id,
      COALESCE(r.reason, 'Rattrapage sélection campagne active'), NULL
    );
  END LOOP;
END;
$$;
