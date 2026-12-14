-- ============================================================================
-- Migration 007 : Réservations atomiques en temps réel, libération,
--                 répartition automatique à la clôture, et journal activity_logs
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Adapter campaign_allocations pour gérer les statuts de réservation
-- ----------------------------------------------------------------------------
ALTER TABLE public.campaign_allocations
  ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'RESERVED'
    CHECK (status IN ('RESERVED', 'VALIDATED', 'RELEASED')),
  ADD COLUMN IF NOT EXISTS released_at TIMESTAMPTZ NULL,
  ADD COLUMN IF NOT EXISTS released_by_admin UUID NULL REFERENCES public.admin_profiles(id) ON DELETE SET NULL;

-- Remplacer l'unicité absolue par une unicité sur les réservations/attributions ACTIVES uniquement
-- (permet de conserver les réservations libérées tout en garantissant 1 seul parrain actif)
ALTER TABLE public.campaign_allocations
  DROP CONSTRAINT IF EXISTS uq_allocation_filleul;

DROP INDEX IF EXISTS public.uq_active_allocation_filleul;
CREATE UNIQUE INDEX uq_active_allocation_filleul
  ON public.campaign_allocations (campaign_id, filleul_id)
  WHERE status IN ('RESERVED', 'VALIDATED');

CREATE INDEX IF NOT EXISTS idx_allocations_campaign_status
  ON public.campaign_allocations (campaign_id, status);

-- Mettre à jour le trigger de validation pour ne compter que les lignes ACTIVES
CREATE OR REPLACE FUNCTION public.trg_validate_campaign_allocation()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_el    public.eligible_parrains%ROWTYPE;
  v_c     public.selection_campaigns%ROWTYPE;
  v_f     public.participants%ROWTYPE;
  v_pp    public.participants%ROWTYPE;
  v_count INTEGER;
BEGIN
  IF NEW.status = 'RELEASED' THEN
    RETURN NEW;
  END IF;

  SELECT * INTO v_el FROM public.eligible_parrains WHERE id = NEW.eligible_parrain_id FOR UPDATE;
  IF NOT FOUND OR v_el.status <> 'ACTIVE' THEN
    RAISE EXCEPTION 'Parrain autorisé introuvable ou retiré de la campagne.';
  END IF;
  IF NEW.campaign_id <> v_el.campaign_id THEN
    RAISE EXCEPTION 'Campagne incohérente pour ce parrain.';
  END IF;

  SELECT * INTO v_c FROM public.selection_campaigns WHERE id = NEW.campaign_id;
  IF v_c.status = 'FINALIZED' THEN
    RAISE EXCEPTION 'La campagne est finalisée : toute modification passe par l''administration (réattribution).';
  END IF;

  SELECT * INTO v_f FROM public.participants WHERE id = NEW.filleul_id;
  IF NOT FOUND OR v_f.role <> 'FILLEUL' THEN
    RAISE EXCEPTION 'Le participant attribué n''est pas un filleul.';
  END IF;
  IF v_f.family IS DISTINCT FROM v_el.family THEN
    RAISE EXCEPTION 'Interdit de mélanger les filières : parrain % / filleul %.', v_el.family, coalesce(v_f.family, 'inconnue');
  END IF;

  SELECT * INTO v_pp FROM public.participants WHERE id = v_el.participant_id;
  IF v_pp.id = v_f.id THEN
    RAISE EXCEPTION 'Auto-attribution interdite.';
  END IF;

  SELECT count(*) INTO v_count
  FROM public.campaign_allocations
  WHERE eligible_parrain_id = NEW.eligible_parrain_id
    AND status IN ('RESERVED', 'VALIDATED')
    AND id <> NEW.id;
  IF v_count >= v_c.max_filleuls_per_parrain THEN
    RAISE EXCEPTION 'Maximum % filleuls par parrain atteint (attribution refusée).', v_c.max_filleuls_per_parrain;
  END IF;

  RETURN NEW;
END;
$$;

-- ----------------------------------------------------------------------------
-- 2. Table activity_logs (journal complet, persistant et immuable)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.activity_logs (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  campaign_id         UUID NOT NULL REFERENCES public.selection_campaigns(id) ON DELETE RESTRICT,
  eligible_parrain_id UUID NULL REFERENCES public.eligible_parrains(id) ON DELETE SET NULL,
  filleul_id          UUID NULL REFERENCES public.participants(id) ON DELETE SET NULL,
  admin_id            UUID NULL REFERENCES public.admin_profiles(id) ON DELETE SET NULL,
  family              TEXT NULL CHECK (family IN ('GI', 'GRT')),
  event_type          TEXT NOT NULL CHECK (event_type IN (
    'FORM_CONSULTED',
    'SELECTION_STARTED',
    'FILLEUL_SELECTED',
    'FILLEUL_REMOVED',
    'SELECTION_CONFIRMED',
    'SELECTION_MODIFIED',
    'RESERVATION_RELEASED_BY_ADMIN',
    'ALLOCATION_VALIDATED',
    'AUTO_DISTRIBUTED',
    'ADMIN_ALLOCATED'
  )),
  metadata            JSONB NULL,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_activity_logs_campaign_created
  ON public.activity_logs (campaign_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_activity_logs_parrain_created
  ON public.activity_logs (eligible_parrain_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_activity_logs_filleul_created
  ON public.activity_logs (filleul_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_activity_logs_event_type
  ON public.activity_logs (campaign_id, event_type);

ALTER TABLE public.activity_logs ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.activity_logs FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.activity_logs TO service_role;
GRANT SELECT ON public.activity_logs TO authenticated;

DROP POLICY IF EXISTS activity_logs_admin_select ON public.activity_logs;
CREATE POLICY activity_logs_admin_select
  ON public.activity_logs FOR SELECT
  TO authenticated
  USING (public.is_active_admin());

-- ----------------------------------------------------------------------------
-- 3. Fonction d'enregistrement d'activité côté serveur
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.log_parrain_activity(
  p_campaign   UUID,
  p_eligible   UUID,
  p_filleul    UUID,
  p_admin      UUID,
  p_family     TEXT,
  p_event_type TEXT,
  p_metadata   JSONB DEFAULT NULL
) RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_id UUID;
BEGIN
  INSERT INTO public.activity_logs (
    campaign_id, eligible_parrain_id, filleul_id, admin_id, family, event_type, metadata
  ) VALUES (
    p_campaign, p_eligible, p_filleul, p_admin, p_family, p_event_type, p_metadata
  )
  RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;

-- ----------------------------------------------------------------------------
-- 4. Réservation atomique en temps réel lors de la confirmation parrain
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.parrain_save_selection(p_eligible UUID, p_filleul_ids UUID[])
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_el        public.eligible_parrains%ROWTYPE;
  v_c         public.selection_campaigns%ROWTYPE;
  v_f         public.participants%ROWTYPE;
  v_ids       UUID[];
  v_existing  UUID[];
  v_id        UUID;
  v_rank      INTEGER := 0;
  v_had_sub   BOOLEAN := false;
BEGIN
  SELECT * INTO v_el FROM public.eligible_parrains WHERE id = p_eligible FOR UPDATE;
  IF NOT FOUND OR v_el.status <> 'ACTIVE' THEN
    RAISE EXCEPTION 'Parrain non autorisé.';
  END IF;

  SELECT * INTO v_c FROM public.selection_campaigns WHERE id = v_el.campaign_id;
  IF NOT (v_c.status = 'OPEN' OR (v_c.status = 'RESOLUTION' AND v_el.can_complete)) THEN
    RAISE EXCEPTION 'La campagne n''accepte plus de modification de votre sélection.';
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
  IF coalesce(array_length(v_ids, 1), 0) > v_c.max_filleuls_per_parrain THEN
    RAISE EXCEPTION 'Vous ne pouvez pas sélectionner plus de % filleuls.', v_c.max_filleuls_per_parrain;
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.parrain_submissions WHERE eligible_parrain_id = p_eligible
  ) INTO v_had_sub;

  -- Filleuls déjà réservés ou validés par CE parrain
  SELECT coalesce(array_agg(filleul_id), '{}') INTO v_existing
  FROM public.campaign_allocations
  WHERE campaign_id = v_el.campaign_id
    AND eligible_parrain_id = p_eligible
    AND status IN ('RESERVED', 'VALIDATED');

  -- Empêcher le retrait d'un filleul déjà validé par l'administration
  IF EXISTS (
    SELECT 1 FROM public.campaign_allocations
    WHERE campaign_id = v_el.campaign_id
      AND eligible_parrain_id = p_eligible
      AND status = 'VALIDATED'
      AND NOT (filleul_id = ANY (v_ids))
  ) THEN
    RAISE EXCEPTION 'Un filleul déjà validé par l''administration ne peut pas être retiré.';
  END IF;

  -- 1. Libérer les réservations que CE parrain retire de sa sélection
  FOR v_id IN
    SELECT filleul_id FROM public.campaign_allocations
    WHERE campaign_id = v_el.campaign_id
      AND eligible_parrain_id = p_eligible
      AND status = 'RESERVED'
      AND NOT (filleul_id = ANY (v_ids))
  LOOP
    UPDATE public.campaign_allocations
    SET status = 'RELEASED', released_at = now(), reason = 'Retiré par le parrain'
    WHERE campaign_id = v_el.campaign_id
      AND eligible_parrain_id = p_eligible
      AND filleul_id = v_id
      AND status = 'RESERVED';

    PERFORM public.log_parrain_activity(
      v_el.campaign_id, p_eligible, v_id, NULL, v_el.family, 'FILLEUL_REMOVED',
      jsonb_build_object('source', 'PARRAIN')
    );
  END LOOP;

  -- 2. Réserver atomiquement chaque nouveau filleul
  FOREACH v_id IN ARRAY v_ids LOOP
    SELECT * INTO v_f FROM public.participants WHERE id = v_id;
    IF NOT FOUND OR v_f.role <> 'FILLEUL' THEN
      RAISE EXCEPTION 'Étudiant non éligible comme filleul.';
    END IF;
    IF v_f.family IS DISTINCT FROM v_el.family THEN
      RAISE EXCEPTION 'Vous ne pouvez choisir que des filleuls de la filière %.', v_el.family;
    END IF;

    IF NOT (v_id = ANY (v_existing)) THEN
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
    END IF;
  END LOOP;

  -- 3. Synchroniser parrain_preferences pour traçabilité
  UPDATE public.parrain_preferences
  SET status = 'WITHDRAWN'
  WHERE eligible_parrain_id = p_eligible
    AND status IN ('ACTIVE', 'RETAINED')
    AND NOT (filleul_id = ANY (v_ids));

  FOREACH v_id IN ARRAY v_ids LOOP
    v_rank := v_rank + 1;
    INSERT INTO public.parrain_preferences (campaign_id, eligible_parrain_id, filleul_id, rank, status)
    VALUES (v_el.campaign_id, p_eligible, v_id, LEAST(v_rank, 5), 'RETAINED')
    ON CONFLICT (campaign_id, eligible_parrain_id, filleul_id)
    DO UPDATE SET status = 'RETAINED', rank = EXCLUDED.rank;
  END LOOP;

  INSERT INTO public.parrain_submissions (eligible_parrain_id, campaign_id)
  VALUES (p_eligible, v_el.campaign_id)
  ON CONFLICT (eligible_parrain_id)
  DO UPDATE SET submitted_at = now(), updated_at = now(), submit_count = public.parrain_submissions.submit_count + 1;

  PERFORM public.log_parrain_activity(
    v_el.campaign_id, p_eligible, NULL, NULL, v_el.family,
    CASE WHEN v_had_sub THEN 'SELECTION_MODIFIED' ELSE 'SELECTION_CONFIRMED' END,
    jsonb_build_object('count', coalesce(array_length(v_ids, 1), 0))
  );

  RETURN jsonb_build_object('reserved', coalesce(array_length(v_ids, 1), 0));
END;
$$;

-- ----------------------------------------------------------------------------
-- 5. Répartition automatique côté base (appelée à la clôture ou à la demande)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.campaign_auto_distribute_remaining(
  p_campaign UUID,
  p_admin    UUID DEFAULT NULL
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_c        public.selection_campaigns%ROWTYPE;
  v_fam      TEXT;
  v_p_id     UUID;
  v_f_id     UUID;
  v_cnt      INTEGER;
  v_placed   INTEGER := 0;
  v_gi_cnt   INTEGER := 0;
  v_grt_cnt  INTEGER := 0;
BEGIN
  SELECT * INTO v_c FROM public.selection_campaigns WHERE id = p_campaign FOR UPDATE;
  IF NOT FOUND OR v_c.status = 'FINALIZED' THEN
    RAISE EXCEPTION 'Campagne introuvable ou déjà finalisée.';
  END IF;

  FOREACH v_fam IN ARRAY ARRAY['GI', 'GRT'] LOOP
    -- Phase 1 : Priorité absolue aux parrains ayant 0 filleul actif
    FOR v_p_id IN
      SELECT ep.id
      FROM public.eligible_parrains ep
      JOIN public.participants p ON p.id = ep.participant_id
      WHERE ep.campaign_id = p_campaign
        AND ep.status = 'ACTIVE'
        AND ep.family = v_fam
        AND NOT EXISTS (
          SELECT 1 FROM public.campaign_allocations a
          WHERE a.campaign_id = p_campaign
            AND a.eligible_parrain_id = ep.id
            AND a.status IN ('RESERVED', 'VALIDATED')
        )
      ORDER BY coalesce(p.full_name, '') ASC, ep.id ASC
    LOOP
      SELECT f.id INTO v_f_id
      FROM public.participants f
      WHERE f.role = 'FILLEUL'
        AND f.family = v_fam
        AND NOT EXISTS (
          SELECT 1 FROM public.campaign_allocations a
          WHERE a.campaign_id = p_campaign
            AND a.filleul_id = f.id
            AND a.status IN ('RESERVED', 'VALIDATED')
        )
      ORDER BY coalesce(f.full_name, '') ASC, f.id ASC
      LIMIT 1;

      EXIT WHEN v_f_id IS NULL;

      INSERT INTO public.campaign_allocations (
        campaign_id, filleul_id, eligible_parrain_id, source, status, created_by, reason
      ) VALUES (
        p_campaign, v_f_id, v_p_id, 'AUTO_PROPOSAL', 'RESERVED', p_admin,
        'Répartition automatique (priorité parrain sans filleul)'
      );
      PERFORM public._campaign_hist(
        p_campaign, v_f_id, NULL, v_p_id, 'AUTO_ALLOCATED',
        'Répartition automatique (priorité parrain sans filleul)', p_admin
      );
      PERFORM public.log_parrain_activity(
        p_campaign, v_p_id, v_f_id, p_admin, v_fam, 'AUTO_DISTRIBUTED',
        jsonb_build_object('phase', 1)
      );

      v_placed := v_placed + 1;
      IF v_fam = 'GI' THEN v_gi_cnt := v_gi_cnt + 1; ELSE v_grt_cnt := v_grt_cnt + 1; END IF;
    END LOOP;

    -- Phase 2 : Répartition équilibrée pour les filleuls restants (moins chargés d'abord, max 5)
    LOOP
      SELECT f.id INTO v_f_id
      FROM public.participants f
      WHERE f.role = 'FILLEUL'
        AND f.family = v_fam
        AND NOT EXISTS (
          SELECT 1 FROM public.campaign_allocations a
          WHERE a.campaign_id = p_campaign
            AND a.filleul_id = f.id
            AND a.status IN ('RESERVED', 'VALIDATED')
        )
      ORDER BY coalesce(f.full_name, '') ASC, f.id ASC
      LIMIT 1;

      EXIT WHEN v_f_id IS NULL;

      SELECT ep.id, count(a.id)::int INTO v_p_id, v_cnt
      FROM public.eligible_parrains ep
      JOIN public.participants p ON p.id = ep.participant_id
      LEFT JOIN public.campaign_allocations a
        ON a.eligible_parrain_id = ep.id
       AND a.campaign_id = p_campaign
       AND a.status IN ('RESERVED', 'VALIDATED')
      WHERE ep.campaign_id = p_campaign
        AND ep.status = 'ACTIVE'
        AND ep.family = v_fam
      GROUP BY ep.id, p.full_name
      HAVING count(a.id) < v_c.max_filleuls_per_parrain
      ORDER BY count(a.id) ASC, coalesce(p.full_name, '') ASC, ep.id ASC
      LIMIT 1;

      EXIT WHEN v_p_id IS NULL;

      INSERT INTO public.campaign_allocations (
        campaign_id, filleul_id, eligible_parrain_id, source, status, created_by, reason
      ) VALUES (
        p_campaign, v_f_id, v_p_id, 'AUTO_PROPOSAL', 'RESERVED', p_admin,
        'Répartition automatique équilibrée'
      );
      PERFORM public._campaign_hist(
        p_campaign, v_f_id, NULL, v_p_id, 'AUTO_ALLOCATED',
        'Répartition automatique équilibrée', p_admin
      );
      PERFORM public.log_parrain_activity(
        p_campaign, v_p_id, v_f_id, p_admin, v_fam, 'AUTO_DISTRIBUTED',
        jsonb_build_object('phase', 2)
      );

      v_placed := v_placed + 1;
      IF v_fam = 'GI' THEN v_gi_cnt := v_gi_cnt + 1; ELSE v_grt_cnt := v_grt_cnt + 1; END IF;
    END LOOP;
  END LOOP;

  PERFORM public._campaign_audit(
    p_admin, 'CAMPAIGN_AUTO_DISTRIBUTED', 'campaign', p_campaign,
    jsonb_build_object('placed_total', v_placed, 'gi', v_gi_cnt, 'grt', v_grt_cnt), NULL
  );

  RETURN jsonb_build_object('placed_total', v_placed, 'gi', v_gi_cnt, 'grt', v_grt_cnt);
END;
$$;

-- Mettre à jour admin_campaign_transition : à la clôture (OPEN -> CLOSED),
-- déclencher automatiquement campaign_auto_distribute_remaining
CREATE OR REPLACE FUNCTION public.admin_campaign_transition(p_campaign UUID, p_to TEXT, p_admin UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_c      public.selection_campaigns%ROWTYPE;
  v_active INTEGER;
  v_mat    JSONB := NULL;
BEGIN
  SELECT * INTO v_c FROM public.selection_campaigns WHERE id = p_campaign FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Campagne introuvable.'; END IF;

  IF NOT (
       (v_c.status = 'PREPARATION' AND p_to = 'OPEN')
    OR (v_c.status = 'OPEN'        AND p_to = 'CLOSED')
    OR (v_c.status = 'CLOSED'      AND p_to IN ('OPEN','RESOLUTION'))
    OR (v_c.status = 'RESOLUTION'  AND p_to = 'VALIDATION')
    OR (v_c.status = 'VALIDATION'  AND p_to = 'RESOLUTION')
  ) THEN
    RAISE EXCEPTION 'Transition interdite : % -> % (la finalisation passe par la validation finale).', v_c.status, p_to;
  END IF;

  IF p_to = 'OPEN' THEN
    SELECT count(*) INTO v_active FROM public.eligible_parrains WHERE campaign_id = p_campaign AND status = 'ACTIVE';
    IF v_active = 0 THEN
      RAISE EXCEPTION 'Impossible d''ouvrir la campagne : aucun parrain autorisé n''a été sélectionné.';
    END IF;
  END IF;

  UPDATE public.selection_campaigns
  SET status = p_to,
      opened_at = CASE WHEN p_to = 'OPEN' AND opened_at IS NULL THEN now() ELSE opened_at END,
      closed_at = CASE WHEN p_to = 'CLOSED' THEN now() ELSE closed_at END
  WHERE id = p_campaign;

  IF v_c.status = 'OPEN' AND p_to = 'CLOSED' THEN
    v_mat := public.campaign_auto_distribute_remaining(p_campaign, p_admin);
  ELSIF v_c.status = 'CLOSED' AND p_to = 'RESOLUTION' THEN
    v_mat := public.campaign_auto_distribute_remaining(p_campaign, p_admin);
  END IF;

  PERFORM public._campaign_audit(
    p_admin, 'CAMPAIGN_STATUS_CHANGED', 'campaign', p_campaign,
    jsonb_build_object('from', v_c.status, 'to', p_to), v_mat
  );
  RETURN jsonb_build_object('status', p_to, 'auto_distributed', v_mat);
END;
$$;

-- ----------------------------------------------------------------------------
-- 6. Mettre à jour admin_set_allocation, admin_apply_distribution,
--    campaign_overview, campaign_validation_report, admin_finalize_campaign
--    pour tenir compte de status IN ('RESERVED', 'VALIDATED')
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_set_allocation(
  p_campaign UUID, p_filleul UUID, p_eligible UUID, p_admin UUID, p_reason TEXT DEFAULT NULL
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_c    public.selection_campaigns%ROWTYPE;
  v_old  public.campaign_allocations%ROWTYPE;
  v_fam  TEXT;
BEGIN
  SELECT * INTO v_c FROM public.selection_campaigns WHERE id = p_campaign FOR UPDATE;
  IF NOT FOUND OR v_c.status = 'FINALIZED' THEN
    RAISE EXCEPTION 'Campagne introuvable ou déjà finalisée.';
  END IF;

  SELECT family INTO v_fam FROM public.participants WHERE id = p_filleul;

  SELECT * INTO v_old FROM public.campaign_allocations
  WHERE campaign_id = p_campaign AND filleul_id = p_filleul AND status IN ('RESERVED', 'VALIDATED')
  FOR UPDATE;

  IF p_eligible IS NULL THEN
    IF NOT FOUND THEN RAISE EXCEPTION 'Aucune réservation ou attribution active à libérer.'; END IF;
    UPDATE public.campaign_allocations
    SET status = 'RELEASED', released_at = now(), released_by_admin = p_admin, reason = coalesce(p_reason, 'Libéré par l''administration')
    WHERE id = v_old.id;

    UPDATE public.parrain_preferences
    SET status = 'NOT_RETAINED', decided_at = now(), decided_by = p_admin
    WHERE campaign_id = p_campaign AND filleul_id = p_filleul AND status IN ('ACTIVE', 'RETAINED');

    UPDATE public.eligible_parrains SET can_complete = true WHERE id = v_old.eligible_parrain_id;
    PERFORM public._campaign_hist(p_campaign, p_filleul, v_old.eligible_parrain_id, NULL, 'ADMIN_UNALLOCATED', coalesce(p_reason, 'Libéré par l''administration'), p_admin);
    PERFORM public.log_parrain_activity(p_campaign, v_old.eligible_parrain_id, p_filleul, p_admin, v_fam, 'RESERVATION_RELEASED_BY_ADMIN', jsonb_build_object('reason', p_reason));
    PERFORM public._campaign_audit(p_admin, 'ALLOCATION_RELEASED', 'participant', p_filleul,
      jsonb_build_object('eligible_parrain_id', v_old.eligible_parrain_id), jsonb_build_object('reason', p_reason));
    RETURN jsonb_build_object('released', true);
  END IF;

  IF FOUND THEN
    IF v_old.eligible_parrain_id = p_eligible THEN
      RETURN jsonb_build_object('changed', false);
    END IF;
    UPDATE public.campaign_allocations
    SET status = 'RELEASED', released_at = now(), released_by_admin = p_admin, reason = 'Réattribué par l''administration'
    WHERE id = v_old.id;
    UPDATE public.parrain_preferences
    SET status = 'NOT_RETAINED', decided_at = now(), decided_by = p_admin
    WHERE campaign_id = p_campaign AND filleul_id = p_filleul AND eligible_parrain_id = v_old.eligible_parrain_id AND status IN ('ACTIVE','RETAINED');
  END IF;

  INSERT INTO public.campaign_allocations (campaign_id, filleul_id, eligible_parrain_id, source, status, created_by, reason)
  VALUES (p_campaign, p_filleul, p_eligible, 'ADMIN_MANUAL', 'RESERVED', p_admin, p_reason);

  PERFORM public._campaign_sync_prefs(p_campaign, p_filleul, p_eligible, p_admin);
  PERFORM public._campaign_hist(p_campaign, p_filleul,
    CASE WHEN v_old.id IS NOT NULL THEN v_old.eligible_parrain_id ELSE NULL END, p_eligible,
    'ADMIN_ALLOCATED', p_reason, p_admin);
  PERFORM public.log_parrain_activity(p_campaign, p_eligible, p_filleul, p_admin, v_fam, 'ADMIN_ALLOCATED', jsonb_build_object('reason', p_reason));
  PERFORM public._campaign_audit(p_admin, 'ALLOCATION_SET_MANUALLY', 'participant', p_filleul,
    jsonb_build_object('eligible_parrain_id', p_eligible), jsonb_build_object('reason', p_reason));
  RETURN jsonb_build_object('changed', true);
END;
$$;

CREATE OR REPLACE FUNCTION public.campaign_overview(p_campaign UUID)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_max INTEGER; v_fam TEXT; v_res JSONB := '{}'::jsonb;
  v_p INTEGER; v_f INTEGER; v_sub INTEGER; v_req INTEGER; v_alloc INTEGER; v_conf INTEGER; v_zero INTEGER; v_full INTEGER;
BEGIN
  SELECT max_filleuls_per_parrain INTO v_max FROM public.selection_campaigns WHERE id = p_campaign;
  IF NOT FOUND THEN RETURN NULL; END IF;

  FOREACH v_fam IN ARRAY ARRAY['GI','GRT'] LOOP
    SELECT count(*) INTO v_p FROM public.eligible_parrains WHERE campaign_id = p_campaign AND status = 'ACTIVE' AND family = v_fam;
    SELECT count(*) INTO v_f FROM public.participants WHERE role = 'FILLEUL' AND family = v_fam;
    SELECT count(*) INTO v_sub FROM public.parrain_submissions s
      JOIN public.eligible_parrains e ON e.id = s.eligible_parrain_id AND e.status = 'ACTIVE'
      WHERE s.campaign_id = p_campaign AND e.family = v_fam;
    SELECT count(*) INTO v_alloc FROM public.campaign_allocations a
      JOIN public.eligible_parrains e ON e.id = a.eligible_parrain_id
      WHERE a.campaign_id = p_campaign AND a.status IN ('RESERVED', 'VALIDATED') AND e.family = v_fam;
    v_req := v_alloc;
    v_conf := 0;
    SELECT count(*) INTO v_zero FROM public.eligible_parrains e
      WHERE e.campaign_id = p_campaign AND e.status = 'ACTIVE' AND e.family = v_fam
        AND NOT EXISTS (SELECT 1 FROM public.campaign_allocations a WHERE a.eligible_parrain_id = e.id AND a.status IN ('RESERVED', 'VALIDATED'));
    SELECT count(*) INTO v_full FROM public.eligible_parrains e
      WHERE e.campaign_id = p_campaign AND e.status = 'ACTIVE' AND e.family = v_fam
        AND (SELECT count(*) FROM public.campaign_allocations a WHERE a.eligible_parrain_id = e.id AND a.status IN ('RESERVED', 'VALIDATED')) >= v_max;

    v_res := v_res || jsonb_build_object(v_fam, jsonb_build_object(
      'parrains_total', v_p,
      'filleuls_total', v_f,
      'parrains_submitted', v_sub,
      'parrains_not_participated', v_p - v_sub,
      'filleuls_selected', v_req,
      'filleuls_unallocated', v_f - v_alloc,
      'conflicts', v_conf,
      'parrains_zero', v_zero,
      'parrains_full', v_full,
      'allocations_to_validate', v_alloc,
      'min_parrains_needed', CASE WHEN v_f = 0 THEN 0 ELSE ceil(v_f::numeric / v_max)::int END,
      'feasible', (v_p <= v_f AND v_f <= v_max * v_p)
    ));
  END LOOP;
  RETURN v_res;
END;
$$;

CREATE OR REPLACE FUNCTION public.campaign_validation_report(p_campaign UUID)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_max INTEGER; v_fam TEXT; v_p INTEGER; v_f INTEGER; v_alloc INTEGER; v_zero INTEGER; v_over INTEGER; v_unalloc INTEGER;
  v_errs JSONB; v_all JSONB := '[]'::jsonb; v_fams JSONB := '{}'::jsonb;
BEGIN
  SELECT max_filleuls_per_parrain INTO v_max FROM public.selection_campaigns WHERE id = p_campaign;
  IF NOT FOUND THEN RETURN NULL; END IF;

  FOREACH v_fam IN ARRAY ARRAY['GI','GRT'] LOOP
    v_errs := '[]'::jsonb;
    SELECT count(*) INTO v_p FROM public.eligible_parrains WHERE campaign_id = p_campaign AND status = 'ACTIVE' AND family = v_fam;
    SELECT count(*) INTO v_f FROM public.participants WHERE role = 'FILLEUL' AND family = v_fam;
    SELECT count(*) INTO v_alloc FROM public.campaign_allocations a JOIN public.participants f ON f.id = a.filleul_id
      WHERE a.campaign_id = p_campaign AND a.status IN ('RESERVED', 'VALIDATED') AND f.family = v_fam;
    SELECT count(*) INTO v_zero FROM public.eligible_parrains e WHERE e.campaign_id = p_campaign AND e.status = 'ACTIVE' AND e.family = v_fam
      AND NOT EXISTS (SELECT 1 FROM public.campaign_allocations a WHERE a.eligible_parrain_id = e.id AND a.status IN ('RESERVED', 'VALIDATED'));
    SELECT count(*) INTO v_over FROM public.eligible_parrains e WHERE e.campaign_id = p_campaign AND e.status = 'ACTIVE' AND e.family = v_fam
      AND (SELECT count(*) FROM public.campaign_allocations a WHERE a.eligible_parrain_id = e.id AND a.status IN ('RESERVED', 'VALIDATED')) > v_max;
    v_unalloc := v_f - v_alloc;

    IF NOT (v_p = 0 AND v_f = 0) THEN
      IF v_p = 0 THEN v_errs := v_errs || to_jsonb(format('%s : aucun parrain autorisé alors que %s filleul(s) existent.', v_fam, v_f));
      ELSIF v_f < v_p THEN v_errs := v_errs || to_jsonb(format('%s : impossible de donner au moins un filleul à chaque parrain — %s parrains autorisés pour seulement %s filleuls (P ≤ F non respecté, il manque %s filleul(s)).', v_fam, v_p, v_f, v_p - v_f)); END IF;
      IF v_p > 0 AND v_f > v_max * v_p THEN v_errs := v_errs || to_jsonb(format('%s : impossible de placer tous les filleuls avec un maximum de %s par parrain — %s filleuls pour %s parrains (F ≤ %s×P non respecté). Il faut au moins %s parrains : ajoutez-en %s.', v_fam, v_max, v_f, v_p, v_max, ceil(v_f::numeric / v_max)::int, ceil(v_f::numeric / v_max)::int - v_p)); END IF;
      IF v_zero > 0 THEN v_errs := v_errs || to_jsonb(format('%s : %s parrain(s) sans aucun filleul.', v_fam, v_zero)); END IF;
      IF v_over > 0 THEN v_errs := v_errs || to_jsonb(format('%s : %s parrain(s) dépassent %s filleuls.', v_fam, v_over, v_max)); END IF;
      IF v_unalloc > 0 THEN v_errs := v_errs || to_jsonb(format('%s : %s filleul(s) restent sans parrain.', v_fam, v_unalloc)); END IF;
    END IF;
    v_fams := v_fams || jsonb_build_object(v_fam, jsonb_build_object(
      'parrains', v_p, 'filleuls', v_f, 'allocated', v_alloc, 'parrains_zero', v_zero,
      'parrains_over_cap', v_over, 'unallocated', v_unalloc,
      'feasible', (v_p <= v_f AND v_f <= v_max * v_p), 'errors', v_errs));
    v_all := v_all || v_errs;
  END LOOP;
  RETURN jsonb_build_object('ready', jsonb_array_length(v_all) = 0, 'errors', v_all, 'families', v_fams);
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_finalize_campaign(p_campaign UUID, p_admin UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_c      public.selection_campaigns%ROWTYPE;
  v_report JSONB;
  v_n      INTEGER;
BEGIN
  SELECT * INTO v_c FROM public.selection_campaigns WHERE id = p_campaign FOR UPDATE;
  IF NOT FOUND OR v_c.status <> 'VALIDATION' THEN
    RAISE EXCEPTION 'La finalisation n''est possible qu''en phase Validation finale.';
  END IF;

  v_report := public.campaign_validation_report(p_campaign);
  IF NOT (v_report ->> 'ready')::boolean THEN
    RAISE EXCEPTION 'Validation bloquée : %', (v_report -> 'errors')::text;
  END IF;

  CREATE TEMP TABLE _prev_assign ON COMMIT DROP AS
    SELECT a.id, a.filleul_id, a.parrain_id, a.parrain_phone_raw
    FROM public.assignments a
    WHERE a.status = 'ACTIVE'
      AND a.filleul_id IN (
        SELECT filleul_id FROM public.campaign_allocations
        WHERE campaign_id = p_campaign AND status IN ('RESERVED', 'VALIDATED')
      );

  UPDATE public.assignments
  SET status = 'REASSIGNED', ended_at = now(), ended_by = p_admin,
      change_reason = 'Remplacée par la campagne « ' || v_c.name || ' »'
  WHERE id IN (SELECT id FROM _prev_assign);

  UPDATE public.campaign_allocations
  SET status = 'VALIDATED'
  WHERE campaign_id = p_campaign AND status = 'RESERVED';

  CREATE TEMP TABLE _new_assign (id UUID, filleul_id UUID, parrain_id UUID) ON COMMIT DROP;
  WITH ins AS (
    INSERT INTO public.assignments (filleul_id, parrain_id, parrain_phone_raw, parrain_phone_normalized,
                                    matching_status, status, created_by, change_reason, campaign_id)
    SELECT al.filleul_id, ep.participant_id, coalesce(pp.phone_raw, pp.phone), pp.normalized_phone,
           'CAMPAIGN', 'ACTIVE', p_admin, 'Campagne « ' || v_c.name || ' » (' || al.source || ')', p_campaign
    FROM public.campaign_allocations al
    JOIN public.eligible_parrains ep ON ep.id = al.eligible_parrain_id
    JOIN public.participants pp ON pp.id = ep.participant_id
    WHERE al.campaign_id = p_campaign AND al.status = 'VALIDATED'
    RETURNING id, filleul_id, parrain_id
  )
  INSERT INTO _new_assign SELECT * FROM ins;

  SELECT count(*) INTO v_n FROM _new_assign;

  INSERT INTO public.assignment_history (
    filleul_id, previous_assignment_id, new_assignment_id,
    previous_parrain_id, previous_parrain_name, previous_parrain_phone,
    new_parrain_id, new_parrain_name, new_parrain_phone, action, reason, admin_id, campaign_id)
  SELECT n.filleul_id, pa.id, n.id,
         pa.parrain_id, op.full_name, coalesce(pa.parrain_phone_raw, op.phone_raw, op.phone),
         n.parrain_id, np.full_name, coalesce(np.phone_raw, np.phone),
         'CAMPAIGN_FINAL', 'Validation finale de la campagne « ' || v_c.name || ' »', p_admin, p_campaign
  FROM _new_assign n
  LEFT JOIN _prev_assign pa ON pa.filleul_id = n.filleul_id
  LEFT JOIN public.participants op ON op.id = pa.parrain_id
  JOIN public.participants np ON np.id = n.parrain_id;

  INSERT INTO public.activity_logs (campaign_id, eligible_parrain_id, filleul_id, admin_id, family, event_type, metadata)
  SELECT p_campaign, al.eligible_parrain_id, al.filleul_id, p_admin, ep.family, 'ALLOCATION_VALIDATED',
         jsonb_build_object('source', al.source)
  FROM public.campaign_allocations al
  JOIN public.eligible_parrains ep ON ep.id = al.eligible_parrain_id
  WHERE al.campaign_id = p_campaign AND al.status = 'VALIDATED';

  UPDATE public.selection_campaigns SET status = 'FINALIZED', finalized_at = now() WHERE id = p_campaign;

  PERFORM public._campaign_audit(p_admin, 'CAMPAIGN_FINALIZED', 'campaign', p_campaign,
    jsonb_build_object('assignments_created', v_n), NULL);
  RETURN jsonb_build_object('assignments_created', v_n);
END;
$$;

-- Droits d'exécution : service_role uniquement
REVOKE ALL ON FUNCTION public.log_parrain_activity(UUID, UUID, UUID, UUID, TEXT, TEXT, JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.log_parrain_activity(UUID, UUID, UUID, UUID, TEXT, TEXT, JSONB) TO service_role;

REVOKE ALL ON FUNCTION public.campaign_auto_distribute_remaining(UUID, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.campaign_auto_distribute_remaining(UUID, UUID) TO service_role;
