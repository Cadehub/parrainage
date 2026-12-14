-- ============================================================================
-- Migration 004 : Campagne de choix des filleuls par les parrains
--   * famille de filière (GI / GRT) dérivée de participants.filiere
--   * selection_campaigns, eligible_parrains, parrain_submissions,
--     parrain_preferences, campaign_allocations
--   * contraintes appliquées en base (triggers + index uniques + verrous)
--   * RPC transactionnelles (choix parrain, conflits, répartition, finalisation)
-- Les anciennes attributions (assignments / assignment_history) ne sont jamais
-- supprimées : à la finalisation elles passent au statut REASSIGNED.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Famille de filière (GI = GI1+GI2, GRT = GRT1+GRT2)
-- ----------------------------------------------------------------------------
ALTER TABLE public.participants
  ADD COLUMN IF NOT EXISTS family TEXT GENERATED ALWAYS AS (
    CASE
      WHEN upper(btrim(coalesce(filiere, ''))) LIKE 'GRT%' THEN 'GRT'
      WHEN upper(btrim(coalesce(filiere, ''))) LIKE 'GI%'  THEN 'GI'
      ELSE NULL
    END
  ) STORED;

CREATE INDEX IF NOT EXISTS idx_participants_family_role
  ON public.participants (family, role);

-- ----------------------------------------------------------------------------
-- 2. selection_campaigns
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.selection_campaigns (
  id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name                    TEXT NOT NULL CHECK (char_length(trim(name)) >= 2),
  academic_year           TEXT NULL,
  status                  TEXT NOT NULL DEFAULT 'PREPARATION'
                          CHECK (status IN ('PREPARATION','OPEN','CLOSED','RESOLUTION','VALIDATION','FINALIZED')),
  max_filleuls_per_parrain INTEGER NOT NULL DEFAULT 5 CHECK (max_filleuls_per_parrain BETWEEN 1 AND 5),
  opened_at               TIMESTAMPTZ NULL,
  closed_at               TIMESTAMPTZ NULL,
  finalized_at            TIMESTAMPTZ NULL,
  created_by              UUID NULL REFERENCES public.admin_profiles(id) ON DELETE SET NULL,
  created_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at              TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Une seule campagne non finalisée à la fois
CREATE UNIQUE INDEX IF NOT EXISTS idx_one_unfinalized_campaign
  ON public.selection_campaigns ((true)) WHERE status <> 'FINALIZED';

CREATE TRIGGER trg_selection_campaigns_updated_at
  BEFORE UPDATE ON public.selection_campaigns
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 3. eligible_parrains
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.eligible_parrains (
  id                       UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  campaign_id              UUID NOT NULL REFERENCES public.selection_campaigns(id) ON DELETE RESTRICT,
  participant_id           UUID NOT NULL REFERENCES public.participants(id) ON DELETE RESTRICT,
  family                   TEXT NOT NULL CHECK (family IN ('GI','GRT')),
  status                   TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','REMOVED')),
  access_code_hash         TEXT NULL,
  access_code_version      INTEGER NOT NULL DEFAULT 0,
  access_code_generated_at TIMESTAMPTZ NULL,
  access_code_revoked_at   TIMESTAMPTZ NULL,
  failed_attempts          INTEGER NOT NULL DEFAULT 0,
  locked_until             TIMESTAMPTZ NULL,
  last_login_at            TIMESTAMPTZ NULL,
  can_complete             BOOLEAN NOT NULL DEFAULT false,
  added_by                 UUID NULL REFERENCES public.admin_profiles(id) ON DELETE SET NULL,
  created_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
  removed_at               TIMESTAMPTZ NULL,
  CONSTRAINT uq_eligible_campaign_participant UNIQUE (campaign_id, participant_id)
);

CREATE INDEX IF NOT EXISTS idx_eligible_parrains_campaign ON public.eligible_parrains (campaign_id, status);
CREATE INDEX IF NOT EXISTS idx_eligible_parrains_participant ON public.eligible_parrains (participant_id);

CREATE OR REPLACE FUNCTION public.trg_validate_eligible_parrain()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  v_p public.participants%ROWTYPE;
BEGIN
  SELECT * INTO v_p FROM public.participants WHERE id = NEW.participant_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Participant introuvable.';
  END IF;
  IF v_p.role <> 'PARRAIN' THEN
    RAISE EXCEPTION 'Seul un participant de rôle PARRAIN peut être parrain autorisé.';
  END IF;
  IF v_p.family IS NOT NULL AND v_p.family <> NEW.family THEN
    RAISE EXCEPTION 'La famille % ne correspond pas à la filière du participant (%).', NEW.family, v_p.family;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_eligible_parrains_validate
  BEFORE INSERT OR UPDATE OF participant_id, family ON public.eligible_parrains
  FOR EACH ROW EXECUTE FUNCTION public.trg_validate_eligible_parrain();

-- ----------------------------------------------------------------------------
-- 4. parrain_submissions
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.parrain_submissions (
  eligible_parrain_id UUID PRIMARY KEY REFERENCES public.eligible_parrains(id) ON DELETE RESTRICT,
  campaign_id         UUID NOT NULL REFERENCES public.selection_campaigns(id) ON DELETE RESTRICT,
  submitted_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  submit_count        INTEGER NOT NULL DEFAULT 1
);

-- ----------------------------------------------------------------------------
-- 5. parrain_preferences (propositions : jamais une attribution définitive)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.parrain_preferences (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  campaign_id         UUID NOT NULL REFERENCES public.selection_campaigns(id) ON DELETE RESTRICT,
  eligible_parrain_id UUID NOT NULL REFERENCES public.eligible_parrains(id) ON DELETE RESTRICT,
  filleul_id          UUID NOT NULL REFERENCES public.participants(id) ON DELETE RESTRICT,
  rank                SMALLINT NOT NULL DEFAULT 1 CHECK (rank BETWEEN 1 AND 5),
  status              TEXT NOT NULL DEFAULT 'ACTIVE'
                      CHECK (status IN ('ACTIVE','RETAINED','NOT_RETAINED','WITHDRAWN')),
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  decided_at          TIMESTAMPTZ NULL,
  decided_by          UUID NULL REFERENCES public.admin_profiles(id) ON DELETE SET NULL,
  CONSTRAINT uq_pref_parrain_filleul UNIQUE (campaign_id, eligible_parrain_id, filleul_id)
);

CREATE INDEX IF NOT EXISTS idx_pref_filleul_active
  ON public.parrain_preferences (campaign_id, filleul_id) WHERE status = 'ACTIVE';
CREATE INDEX IF NOT EXISTS idx_pref_parrain
  ON public.parrain_preferences (eligible_parrain_id, status);

CREATE TRIGGER trg_pref_updated_at
  BEFORE UPDATE ON public.parrain_preferences
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE OR REPLACE FUNCTION public.trg_validate_parrain_preference()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  v_el    public.eligible_parrains%ROWTYPE;
  v_c     public.selection_campaigns%ROWTYPE;
  v_f     public.participants%ROWTYPE;
  v_count INTEGER;
BEGIN
  -- Verrou de ligne : sérialise toutes les écritures concurrentes d'un même parrain
  SELECT * INTO v_el FROM public.eligible_parrains WHERE id = NEW.eligible_parrain_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Parrain autorisé introuvable.';
  END IF;
  IF NEW.campaign_id <> v_el.campaign_id THEN
    RAISE EXCEPTION 'Campagne incohérente pour ce parrain.';
  END IF;

  SELECT * INTO v_c FROM public.selection_campaigns WHERE id = NEW.campaign_id;
  IF v_c.status = 'FINALIZED' THEN
    RAISE EXCEPTION 'La campagne est finalisée : les choix ne sont plus modifiables.';
  END IF;

  SELECT * INTO v_f FROM public.participants WHERE id = NEW.filleul_id;
  IF NOT FOUND OR v_f.role <> 'FILLEUL' THEN
    RAISE EXCEPTION 'Le participant sélectionné n''est pas un filleul de la liste officielle.';
  END IF;
  IF v_f.family IS DISTINCT FROM v_el.family THEN
    RAISE EXCEPTION 'Un parrain % ne peut choisir que des filleuls % (famille de filière différente).', v_el.family, v_el.family;
  END IF;

  IF NEW.status IN ('ACTIVE','RETAINED') THEN
    IF v_el.status <> 'ACTIVE' THEN
      RAISE EXCEPTION 'Ce parrain n''est plus autorisé dans la campagne.';
    END IF;
    SELECT count(*) INTO v_count
    FROM public.parrain_preferences
    WHERE eligible_parrain_id = NEW.eligible_parrain_id
      AND status IN ('ACTIVE','RETAINED')
      AND id <> NEW.id;
    IF v_count >= v_c.max_filleuls_per_parrain THEN
      RAISE EXCEPTION 'Maximum % filleuls par parrain atteint.', v_c.max_filleuls_per_parrain;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_parrain_preferences_validate
  BEFORE INSERT OR UPDATE ON public.parrain_preferences
  FOR EACH ROW EXECUTE FUNCTION public.trg_validate_parrain_preference();

-- ----------------------------------------------------------------------------
-- 6. campaign_allocations : attributions retenues, en attente de finalisation
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.campaign_allocations (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  campaign_id         UUID NOT NULL REFERENCES public.selection_campaigns(id) ON DELETE RESTRICT,
  filleul_id          UUID NOT NULL REFERENCES public.participants(id) ON DELETE RESTRICT,
  eligible_parrain_id UUID NOT NULL REFERENCES public.eligible_parrains(id) ON DELETE RESTRICT,
  source              TEXT NOT NULL CHECK (source IN ('PARRAIN_CHOICE','CONFLICT_RESOLUTION','AUTO_PROPOSAL','ADMIN_MANUAL')),
  reason              TEXT NULL,
  created_by          UUID NULL REFERENCES public.admin_profiles(id) ON DELETE SET NULL,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- Règle 1 : un filleul, un seul parrain par campagne
  CONSTRAINT uq_allocation_filleul UNIQUE (campaign_id, filleul_id)
);

CREATE INDEX IF NOT EXISTS idx_allocations_parrain ON public.campaign_allocations (eligible_parrain_id);

CREATE TRIGGER trg_allocations_updated_at
  BEFORE UPDATE ON public.campaign_allocations
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE OR REPLACE FUNCTION public.trg_validate_campaign_allocation()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  v_el    public.eligible_parrains%ROWTYPE;
  v_c     public.selection_campaigns%ROWTYPE;
  v_f     public.participants%ROWTYPE;
  v_pp    public.participants%ROWTYPE;
  v_count INTEGER;
BEGIN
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
    AND id <> NEW.id;
  IF v_count >= v_c.max_filleuls_per_parrain THEN
    RAISE EXCEPTION 'Maximum % filleuls par parrain atteint (attribution refusée).', v_c.max_filleuls_per_parrain;
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_campaign_allocations_validate
  BEFORE INSERT OR UPDATE OF filleul_id, eligible_parrain_id, campaign_id ON public.campaign_allocations
  FOR EACH ROW EXECUTE FUNCTION public.trg_validate_campaign_allocation();

-- ----------------------------------------------------------------------------
-- 7. Extension de assignments / assignment_history (anciennes données conservées)
-- ----------------------------------------------------------------------------
ALTER TABLE public.assignments
  ADD COLUMN IF NOT EXISTS campaign_id UUID NULL REFERENCES public.selection_campaigns(id) ON DELETE SET NULL;

ALTER TABLE public.assignments DROP CONSTRAINT IF EXISTS chk_assignments_matching_status;
ALTER TABLE public.assignments
  ADD CONSTRAINT chk_assignments_matching_status
  CHECK (matching_status IN ('MATCHED','UNMATCHED_PHONE','AMBIGUOUS_PHONE','MANUAL','CAMPAIGN'));

ALTER TABLE public.assignment_history
  ADD COLUMN IF NOT EXISTS campaign_id UUID NULL REFERENCES public.selection_campaigns(id) ON DELETE SET NULL;

DO $$
DECLARE r RECORD;
BEGIN
  FOR r IN
    SELECT conname FROM pg_constraint
    WHERE conrelid = 'public.assignment_history'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) ILIKE '%INITIAL_IMPORT%'
  LOOP
    EXECUTE format('ALTER TABLE public.assignment_history DROP CONSTRAINT %I', r.conname);
  END LOOP;
END $$;

ALTER TABLE public.assignment_history
  ADD CONSTRAINT assignment_history_action_check
  CHECK (action IN (
    'INITIAL_IMPORT','CREATED','REASSIGNED','REVOKED','BULK_CREATED','BULK_REASSIGNED',
    'CHOICE_RETAINED','CONFLICT_RESOLVED','AUTO_ALLOCATED','ADMIN_ALLOCATED','ADMIN_UNALLOCATED','CAMPAIGN_FINAL'
  ));

CREATE INDEX IF NOT EXISTS idx_assignment_history_campaign ON public.assignment_history (campaign_id);

-- Règles 1/3/4 également sur les attributions définitives (INSERT d'une attribution active)
CREATE OR REPLACE FUNCTION public.trg_enforce_assignment_rules()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  v_pf    public.participants%ROWTYPE;
  v_ff    public.participants%ROWTYPE;
  v_count INTEGER;
BEGIN
  IF NEW.status <> 'ACTIVE' OR NEW.parrain_id IS NULL THEN
    RETURN NEW;
  END IF;

  -- Verrou sur la fiche parrain pour sérialiser les insertions concurrentes
  SELECT * INTO v_pf FROM public.participants WHERE id = NEW.parrain_id FOR UPDATE;
  SELECT * INTO v_ff FROM public.participants WHERE id = NEW.filleul_id;

  IF v_pf.family IS NOT NULL AND v_ff.family IS NOT NULL AND v_pf.family <> v_ff.family THEN
    RAISE EXCEPTION 'Interdit de mélanger les filières (parrain % / filleul %).', v_pf.family, v_ff.family;
  END IF;

  SELECT count(*) INTO v_count
  FROM public.assignments
  WHERE parrain_id = NEW.parrain_id AND status = 'ACTIVE' AND id <> NEW.id;
  IF v_count >= 5 THEN
    RAISE EXCEPTION 'Un parrain ne peut pas avoir plus de 5 filleuls actifs.';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_assignments_enforce_rules ON public.assignments;
CREATE TRIGGER trg_assignments_enforce_rules
  BEFORE INSERT ON public.assignments
  FOR EACH ROW EXECUTE FUNCTION public.trg_enforce_assignment_rules();

-- ----------------------------------------------------------------------------
-- 8. RLS : aucun accès direct anon/authenticated (tout passe par le serveur)
-- ----------------------------------------------------------------------------
ALTER TABLE public.selection_campaigns  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.eligible_parrains    ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.parrain_submissions  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.parrain_preferences  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.campaign_allocations ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.selection_campaigns, public.eligible_parrains, public.parrain_submissions,
              public.parrain_preferences, public.campaign_allocations FROM anon, authenticated;
GRANT ALL ON public.selection_campaigns, public.eligible_parrains, public.parrain_submissions,
             public.parrain_preferences, public.campaign_allocations TO service_role;

-- Lecture réservée aux administrateurs actifs (jamais le hash du code d'accès)
GRANT SELECT (id, campaign_id, participant_id, family, status, access_code_version,
              access_code_generated_at, access_code_revoked_at, can_complete, created_at, removed_at)
  ON public.eligible_parrains TO authenticated;
GRANT SELECT ON public.selection_campaigns, public.parrain_submissions,
                public.parrain_preferences, public.campaign_allocations TO authenticated;

CREATE POLICY campaigns_admin_select ON public.selection_campaigns
  FOR SELECT TO authenticated USING (public.is_active_admin());
CREATE POLICY eligible_admin_select ON public.eligible_parrains
  FOR SELECT TO authenticated USING (public.is_active_admin());
CREATE POLICY submissions_admin_select ON public.parrain_submissions
  FOR SELECT TO authenticated USING (public.is_active_admin());
CREATE POLICY prefs_admin_select ON public.parrain_preferences
  FOR SELECT TO authenticated USING (public.is_active_admin());
CREATE POLICY allocations_admin_select ON public.campaign_allocations
  FOR SELECT TO authenticated USING (public.is_active_admin());

-- ----------------------------------------------------------------------------
-- 9. Helpers internes
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._campaign_audit(
  p_admin UUID, p_action TEXT, p_entity TEXT, p_entity_id UUID, p_new JSONB, p_meta JSONB
) RETURNS VOID LANGUAGE sql SET search_path = public AS $$
  INSERT INTO public.audit_logs (admin_id, action, entity_type, entity_id, new_values, metadata)
  VALUES (p_admin, p_action, p_entity, p_entity_id, p_new, p_meta);
$$;

CREATE OR REPLACE FUNCTION public._campaign_hist(
  p_campaign UUID, p_filleul UUID, p_prev_el UUID, p_new_el UUID,
  p_action TEXT, p_reason TEXT, p_admin UUID
) RETURNS VOID LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  v_prev public.participants%ROWTYPE;
  v_new  public.participants%ROWTYPE;
BEGIN
  IF p_prev_el IS NOT NULL THEN
    SELECT p.* INTO v_prev FROM public.participants p
    JOIN public.eligible_parrains e ON e.participant_id = p.id WHERE e.id = p_prev_el;
  END IF;
  IF p_new_el IS NOT NULL THEN
    SELECT p.* INTO v_new FROM public.participants p
    JOIN public.eligible_parrains e ON e.participant_id = p.id WHERE e.id = p_new_el;
  END IF;
  INSERT INTO public.assignment_history (
    filleul_id, previous_parrain_id, previous_parrain_name, previous_parrain_phone,
    new_parrain_id, new_parrain_name, new_parrain_phone, action, reason, admin_id, campaign_id
  ) VALUES (
    p_filleul, v_prev.id, v_prev.full_name, coalesce(v_prev.phone_raw, v_prev.phone),
    v_new.id, v_new.full_name, coalesce(v_new.phone_raw, v_new.phone),
    p_action, p_reason, p_admin, p_campaign
  );
END;
$$;

-- Aligne les préférences d'un filleul après attribution à p_eligible
CREATE OR REPLACE FUNCTION public._campaign_sync_prefs(
  p_campaign UUID, p_filleul UUID, p_eligible UUID, p_admin UUID
) RETURNS VOID LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  -- Les autres demandes actives deviennent « non retenues » et les parrains peuvent compléter
  UPDATE public.eligible_parrains e
  SET can_complete = true
  WHERE e.id IN (
    SELECT eligible_parrain_id FROM public.parrain_preferences
    WHERE campaign_id = p_campaign AND filleul_id = p_filleul
      AND eligible_parrain_id <> p_eligible AND status IN ('ACTIVE','RETAINED')
  );

  UPDATE public.parrain_preferences
  SET status = 'NOT_RETAINED', decided_at = now(), decided_by = p_admin
  WHERE campaign_id = p_campaign AND filleul_id = p_filleul
    AND eligible_parrain_id <> p_eligible AND status IN ('ACTIVE','RETAINED');

  UPDATE public.parrain_preferences
  SET status = 'RETAINED', decided_at = now(), decided_by = p_admin
  WHERE campaign_id = p_campaign AND filleul_id = p_filleul
    AND eligible_parrain_id = p_eligible AND status = 'ACTIVE';
END;
$$;

-- ----------------------------------------------------------------------------
-- 10. Cycle de vie de la campagne
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_campaign_create(p_name TEXT, p_year TEXT, p_admin UUID)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_id UUID;
BEGIN
  INSERT INTO public.selection_campaigns (name, academic_year, created_by)
  VALUES (p_name, p_year, p_admin) RETURNING id INTO v_id;
  PERFORM public._campaign_audit(p_admin, 'CAMPAIGN_CREATED', 'campaign', v_id,
    jsonb_build_object('name', p_name), NULL);
  RETURN jsonb_build_object('id', v_id);
EXCEPTION WHEN unique_violation THEN
  RAISE EXCEPTION 'Une campagne non finalisée existe déjà.';
END;
$$;

CREATE OR REPLACE FUNCTION public.campaign_materialize_choices(p_campaign UUID, p_admin UUID)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  r         RECORD;
  v_ok      INTEGER := 0;
  v_skipped INTEGER := 0;
BEGIN
  -- Seuls les filleuls demandés par UN SEUL parrain sont retenus. Les autres restent des conflits.
  FOR r IN
    SELECT p.filleul_id, (array_agg(p.eligible_parrain_id))[1] AS eligible_id
    FROM public.parrain_preferences p
    WHERE p.campaign_id = p_campaign AND p.status = 'ACTIVE'
      AND NOT EXISTS (SELECT 1 FROM public.campaign_allocations a
                      WHERE a.campaign_id = p_campaign AND a.filleul_id = p.filleul_id)
    GROUP BY p.filleul_id
    HAVING count(*) = 1
  LOOP
    BEGIN
      INSERT INTO public.campaign_allocations (campaign_id, filleul_id, eligible_parrain_id, source, created_by, reason)
      VALUES (p_campaign, r.filleul_id, r.eligible_id, 'PARRAIN_CHOICE', p_admin, 'Choix unique du parrain (aucun conflit)');
      PERFORM public._campaign_sync_prefs(p_campaign, r.filleul_id, r.eligible_id, p_admin);
      PERFORM public._campaign_hist(p_campaign, r.filleul_id, NULL, r.eligible_id, 'CHOICE_RETAINED',
        'Choix unique du parrain (aucun conflit)', p_admin);
      v_ok := v_ok + 1;
    EXCEPTION WHEN OTHERS THEN
      v_skipped := v_skipped + 1;
    END;
  END LOOP;

  PERFORM public._campaign_audit(p_admin, 'CAMPAIGN_CHOICES_MATERIALIZED', 'campaign', p_campaign,
    jsonb_build_object('retained', v_ok, 'skipped', v_skipped), NULL);
  RETURN jsonb_build_object('retained', v_ok, 'skipped', v_skipped);
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_campaign_transition(p_campaign UUID, p_to TEXT, p_admin UUID)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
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
    OR (v_c.status = 'RESOLUTION'  AND p_to IN ('VALIDATION'))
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

  IF v_c.status = 'CLOSED' AND p_to = 'RESOLUTION' THEN
    v_mat := public.campaign_materialize_choices(p_campaign, p_admin);
  END IF;

  PERFORM public._campaign_audit(p_admin, 'CAMPAIGN_STATUS_CHANGED', 'campaign', p_campaign,
    jsonb_build_object('from', v_c.status, 'to', p_to), v_mat);
  RETURN jsonb_build_object('status', p_to, 'materialized', v_mat);
END;
$$;

-- ----------------------------------------------------------------------------
-- 11. Parrains autorisés
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_add_eligible_parrain(
  p_campaign UUID, p_participant UUID, p_family TEXT, p_admin UUID
) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_c  public.selection_campaigns%ROWTYPE;
  v_p  public.participants%ROWTYPE;
  v_id UUID;
BEGIN
  SELECT * INTO v_c FROM public.selection_campaigns WHERE id = p_campaign;
  IF NOT FOUND OR v_c.status = 'FINALIZED' THEN
    RAISE EXCEPTION 'Campagne introuvable ou finalisée.';
  END IF;
  SELECT * INTO v_p FROM public.participants WHERE id = p_participant FOR UPDATE;
  IF NOT FOUND OR v_p.role <> 'PARRAIN' THEN
    RAISE EXCEPTION 'Participant introuvable ou n''ayant pas le rôle PARRAIN.';
  END IF;
  IF p_family NOT IN ('GI','GRT') THEN
    RAISE EXCEPTION 'Famille de filière invalide (GI ou GRT).';
  END IF;
  IF v_p.family IS NOT NULL AND v_p.family <> p_family THEN
    RAISE EXCEPTION 'La filière enregistrée du participant (%) diffère de la famille choisie (%).', v_p.family, p_family;
  END IF;
  IF v_p.family IS NULL THEN
    -- Décision explicite de l'administrateur (journalisée) : la filière manquante est renseignée
    UPDATE public.participants SET filiere = p_family WHERE id = p_participant;
    PERFORM public._campaign_audit(p_admin, 'PARTICIPANT_FILIERE_SET', 'participant', p_participant,
      jsonb_build_object('filiere', p_family), jsonb_build_object('reason', 'Filière absente des fichiers CSV'));
  END IF;

  INSERT INTO public.eligible_parrains (campaign_id, participant_id, family, added_by)
  VALUES (p_campaign, p_participant, p_family, p_admin)
  ON CONFLICT (campaign_id, participant_id)
  DO UPDATE SET status = 'ACTIVE', removed_at = NULL, family = EXCLUDED.family
  RETURNING id INTO v_id;

  PERFORM public._campaign_audit(p_admin, 'ELIGIBLE_PARRAIN_ADDED', 'eligible_parrain', v_id,
    jsonb_build_object('participant_id', p_participant, 'family', p_family), NULL);
  RETURN jsonb_build_object('id', v_id);
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_remove_eligible_parrain(p_eligible UUID, p_admin UUID)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_el public.eligible_parrains%ROWTYPE;
  v_n  INTEGER;
BEGIN
  SELECT * INTO v_el FROM public.eligible_parrains WHERE id = p_eligible FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Parrain autorisé introuvable.'; END IF;
  IF EXISTS (SELECT 1 FROM public.selection_campaigns WHERE id = v_el.campaign_id AND status = 'FINALIZED') THEN
    RAISE EXCEPTION 'Campagne finalisée : retrait impossible.';
  END IF;
  SELECT count(*) INTO v_n FROM public.campaign_allocations WHERE eligible_parrain_id = p_eligible;
  IF v_n > 0 THEN
    RAISE EXCEPTION 'Ce parrain a déjà % filleul(s) attribué(s) : réattribuez-les avant de le retirer.', v_n;
  END IF;

  UPDATE public.parrain_preferences SET status = 'WITHDRAWN', decided_at = now(), decided_by = p_admin
  WHERE eligible_parrain_id = p_eligible AND status IN ('ACTIVE','NOT_RETAINED');
  UPDATE public.eligible_parrains
  SET status = 'REMOVED', removed_at = now(), access_code_hash = NULL,
      access_code_version = access_code_version + 1, access_code_revoked_at = now()
  WHERE id = p_eligible;

  PERFORM public._campaign_audit(p_admin, 'ELIGIBLE_PARRAIN_REMOVED', 'eligible_parrain', p_eligible, NULL, NULL);
  RETURN jsonb_build_object('removed', true);
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_set_access_code(p_eligible UUID, p_hash TEXT, p_admin UUID)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_ver INTEGER;
BEGIN
  UPDATE public.eligible_parrains
  SET access_code_hash = p_hash,
      access_code_version = access_code_version + 1,
      access_code_generated_at = CASE WHEN p_hash IS NULL THEN access_code_generated_at ELSE now() END,
      access_code_revoked_at = CASE WHEN p_hash IS NULL THEN now() ELSE NULL END,
      failed_attempts = 0, locked_until = NULL
  WHERE id = p_eligible AND status = 'ACTIVE'
  RETURNING access_code_version INTO v_ver;
  IF NOT FOUND THEN RAISE EXCEPTION 'Parrain autorisé introuvable ou retiré.'; END IF;
  -- Le code lui-même n'est jamais journalisé
  PERFORM public._campaign_audit(p_admin,
    CASE WHEN p_hash IS NULL THEN 'ACCESS_CODE_REVOKED' ELSE 'ACCESS_CODE_GENERATED' END,
    'eligible_parrain', p_eligible, jsonb_build_object('version', v_ver), NULL);
  RETURN jsonb_build_object('version', v_ver);
END;
$$;

CREATE OR REPLACE FUNCTION public.parrain_register_login_failure(p_eligible UUID)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_locked TIMESTAMPTZ;
BEGIN
  UPDATE public.eligible_parrains
  SET locked_until = CASE WHEN failed_attempts + 1 >= 5 THEN now() + interval '15 minutes' ELSE locked_until END,
      failed_attempts = CASE WHEN failed_attempts + 1 >= 5 THEN 0 ELSE failed_attempts + 1 END
  WHERE id = p_eligible
  RETURNING locked_until INTO v_locked;
  RETURN jsonb_build_object('locked_until', v_locked);
END;
$$;

CREATE OR REPLACE FUNCTION public.parrain_register_login_success(p_eligible UUID)
RETURNS VOID LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  UPDATE public.eligible_parrains SET failed_attempts = 0, locked_until = NULL, last_login_at = now()
  WHERE id = p_eligible;
$$;

-- ----------------------------------------------------------------------------
-- 12. Choix du parrain (remplacement atomique de sa sélection)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.parrain_save_selection(p_eligible UUID, p_filleul_ids UUID[])
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_el       public.eligible_parrains%ROWTYPE;
  v_c        public.selection_campaigns%ROWTYPE;
  v_f        public.participants%ROWTYPE;
  v_retained UUID[];
  v_ids      UUID[];
  v_id       UUID;
  v_rank     INTEGER := 0;
BEGIN
  SELECT * INTO v_el FROM public.eligible_parrains WHERE id = p_eligible FOR UPDATE;
  IF NOT FOUND OR v_el.status <> 'ACTIVE' THEN
    RAISE EXCEPTION 'Parrain non autorisé.';
  END IF;
  SELECT * INTO v_c FROM public.selection_campaigns WHERE id = v_el.campaign_id;
  IF NOT (v_c.status = 'OPEN' OR (v_c.status = 'RESOLUTION' AND v_el.can_complete)) THEN
    RAISE EXCEPTION 'La campagne n''accepte plus de modification de votre sélection.';
  END IF;

  SELECT coalesce(array_agg(filleul_id), '{}') INTO v_retained
  FROM public.parrain_preferences WHERE eligible_parrain_id = p_eligible AND status = 'RETAINED';

  SELECT coalesce(array_agg(x ORDER BY o), '{}') INTO v_ids
  FROM (SELECT x, min(o) AS o FROM unnest(coalesce(p_filleul_ids, '{}')) WITH ORDINALITY AS t(x, o) GROUP BY x) s
  WHERE NOT (x = ANY (v_retained));

  IF coalesce(array_length(v_retained, 1), 0) + coalesce(array_length(v_ids, 1), 0) > v_c.max_filleuls_per_parrain THEN
    RAISE EXCEPTION 'Vous ne pouvez pas sélectionner plus de % filleuls.', v_c.max_filleuls_per_parrain;
  END IF;
  IF coalesce(array_length(v_retained, 1), 0) + coalesce(array_length(v_ids, 1), 0) < 1 THEN
    RAISE EXCEPTION 'Sélectionnez au moins un filleul.';
  END IF;

  FOREACH v_id IN ARRAY v_ids LOOP
    SELECT * INTO v_f FROM public.participants WHERE id = v_id;
    IF NOT FOUND OR v_f.role <> 'FILLEUL' THEN
      RAISE EXCEPTION 'Étudiant non éligible comme filleul.';
    END IF;
    IF v_f.family IS DISTINCT FROM v_el.family THEN
      RAISE EXCEPTION 'Vous ne pouvez choisir que des filleuls de la filière %.', v_el.family;
    END IF;
    IF EXISTS (SELECT 1 FROM public.campaign_allocations WHERE campaign_id = v_el.campaign_id AND filleul_id = v_id) THEN
      RAISE EXCEPTION 'Un des filleuls choisis a déjà été attribué à un autre parrain.';
    END IF;
  END LOOP;

  -- Retire d'abord ce qui n'est plus souhaité (le plafond est vérifié à chaque écriture par trigger)
  UPDATE public.parrain_preferences
  SET status = 'WITHDRAWN'
  WHERE eligible_parrain_id = p_eligible AND status IN ('ACTIVE','NOT_RETAINED')
    AND NOT (filleul_id = ANY (v_ids));

  FOREACH v_id IN ARRAY v_ids LOOP
    v_rank := v_rank + 1;
    INSERT INTO public.parrain_preferences (campaign_id, eligible_parrain_id, filleul_id, rank, status)
    VALUES (v_el.campaign_id, p_eligible, v_id, LEAST(v_rank, 5), 'ACTIVE')
    ON CONFLICT (campaign_id, eligible_parrain_id, filleul_id)
    DO UPDATE SET status = 'ACTIVE', rank = EXCLUDED.rank, decided_at = NULL, decided_by = NULL;
  END LOOP;

  INSERT INTO public.parrain_submissions (eligible_parrain_id, campaign_id)
  VALUES (p_eligible, v_el.campaign_id)
  ON CONFLICT (eligible_parrain_id)
  DO UPDATE SET submitted_at = now(), submit_count = public.parrain_submissions.submit_count + 1;

  PERFORM public._campaign_audit(NULL, 'PARRAIN_SELECTION_SUBMITTED', 'eligible_parrain', p_eligible,
    jsonb_build_object('count', coalesce(array_length(v_ids, 1), 0)),
    jsonb_build_object('actor', 'PARRAIN'));

  RETURN jsonb_build_object('active', coalesce(array_length(v_ids, 1), 0), 'retained', coalesce(array_length(v_retained, 1), 0));
END;
$$;

-- ----------------------------------------------------------------------------
-- 13. Résolution des conflits, attributions manuelles, répartition
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_resolve_conflict(
  p_campaign UUID, p_filleul UUID, p_winner UUID, p_admin UUID, p_reason TEXT DEFAULT NULL
) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_c      public.selection_campaigns%ROWTYPE;
  v_losers TEXT;
  v_n      INTEGER;
BEGIN
  SELECT * INTO v_c FROM public.selection_campaigns WHERE id = p_campaign FOR UPDATE;
  IF NOT FOUND OR v_c.status <> 'RESOLUTION' THEN
    RAISE EXCEPTION 'Les conflits ne se résolvent qu''en phase Résolution.';
  END IF;
  IF EXISTS (SELECT 1 FROM public.campaign_allocations WHERE campaign_id = p_campaign AND filleul_id = p_filleul) THEN
    RAISE EXCEPTION 'Ce filleul est déjà attribué.';
  END IF;
  SELECT count(*) INTO v_n FROM public.parrain_preferences
  WHERE campaign_id = p_campaign AND filleul_id = p_filleul AND status = 'ACTIVE';
  IF v_n < 2 THEN
    RAISE EXCEPTION 'Ce filleul n''est pas en conflit.';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.parrain_preferences
                 WHERE campaign_id = p_campaign AND filleul_id = p_filleul
                   AND eligible_parrain_id = p_winner AND status = 'ACTIVE') THEN
    RAISE EXCEPTION 'Le parrain choisi n''a pas demandé ce filleul.';
  END IF;

  SELECT string_agg(coalesce(pp.full_name, 'Sans nom'), ', ') INTO v_losers
  FROM public.parrain_preferences pr
  JOIN public.eligible_parrains e ON e.id = pr.eligible_parrain_id
  JOIN public.participants pp ON pp.id = e.participant_id
  WHERE pr.campaign_id = p_campaign AND pr.filleul_id = p_filleul
    AND pr.status = 'ACTIVE' AND pr.eligible_parrain_id <> p_winner;

  INSERT INTO public.campaign_allocations (campaign_id, filleul_id, eligible_parrain_id, source, created_by, reason)
  VALUES (p_campaign, p_filleul, p_winner, 'CONFLICT_RESOLUTION', p_admin, p_reason);

  PERFORM public._campaign_sync_prefs(p_campaign, p_filleul, p_winner, p_admin);
  PERFORM public._campaign_hist(p_campaign, p_filleul, NULL, p_winner, 'CONFLICT_RESOLVED',
    concat_ws(' | ', 'Demandes non retenues : ' || v_losers, p_reason), p_admin);
  PERFORM public._campaign_audit(p_admin, 'CONFLICT_RESOLVED', 'participant', p_filleul,
    jsonb_build_object('winner_eligible_id', p_winner),
    jsonb_build_object('not_retained', v_losers, 'reason', p_reason));
  RETURN jsonb_build_object('resolved', true);
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_set_allocation(
  p_campaign UUID, p_filleul UUID, p_eligible UUID, p_admin UUID, p_reason TEXT DEFAULT NULL
) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_c    public.selection_campaigns%ROWTYPE;
  v_old  public.campaign_allocations%ROWTYPE;
BEGIN
  SELECT * INTO v_c FROM public.selection_campaigns WHERE id = p_campaign FOR UPDATE;
  IF NOT FOUND OR v_c.status NOT IN ('RESOLUTION','VALIDATION') THEN
    RAISE EXCEPTION 'Les attributions manuelles ne sont possibles qu''en phase Résolution ou Validation.';
  END IF;

  SELECT * INTO v_old FROM public.campaign_allocations
  WHERE campaign_id = p_campaign AND filleul_id = p_filleul FOR UPDATE;

  IF p_eligible IS NULL THEN
    IF NOT FOUND THEN RAISE EXCEPTION 'Aucune attribution à retirer.'; END IF;
    DELETE FROM public.campaign_allocations WHERE id = v_old.id;
    UPDATE public.parrain_preferences
    SET status = 'NOT_RETAINED', decided_at = now(), decided_by = p_admin
    WHERE campaign_id = p_campaign AND filleul_id = p_filleul AND status = 'RETAINED';
    UPDATE public.eligible_parrains SET can_complete = true WHERE id = v_old.eligible_parrain_id;
    PERFORM public._campaign_hist(p_campaign, p_filleul, v_old.eligible_parrain_id, NULL, 'ADMIN_UNALLOCATED', p_reason, p_admin);
    PERFORM public._campaign_audit(p_admin, 'ALLOCATION_REMOVED', 'participant', p_filleul,
      jsonb_build_object('eligible_parrain_id', v_old.eligible_parrain_id), jsonb_build_object('reason', p_reason));
    RETURN jsonb_build_object('removed', true);
  END IF;

  IF FOUND THEN
    IF v_old.eligible_parrain_id = p_eligible THEN
      RETURN jsonb_build_object('changed', false);
    END IF;
    UPDATE public.parrain_preferences
    SET status = 'NOT_RETAINED', decided_at = now(), decided_by = p_admin
    WHERE campaign_id = p_campaign AND filleul_id = p_filleul
      AND eligible_parrain_id = v_old.eligible_parrain_id AND status = 'RETAINED';
    UPDATE public.campaign_allocations
    SET eligible_parrain_id = p_eligible, source = 'ADMIN_MANUAL', reason = p_reason, created_by = p_admin
    WHERE id = v_old.id;
  ELSE
    INSERT INTO public.campaign_allocations (campaign_id, filleul_id, eligible_parrain_id, source, created_by, reason)
    VALUES (p_campaign, p_filleul, p_eligible, 'ADMIN_MANUAL', p_admin, p_reason);
  END IF;

  PERFORM public._campaign_sync_prefs(p_campaign, p_filleul, p_eligible, p_admin);
  PERFORM public._campaign_hist(p_campaign, p_filleul,
    CASE WHEN v_old.id IS NOT NULL THEN v_old.eligible_parrain_id ELSE NULL END, p_eligible,
    'ADMIN_ALLOCATED', p_reason, p_admin);
  PERFORM public._campaign_audit(p_admin, 'ALLOCATION_SET_MANUALLY', 'participant', p_filleul,
    jsonb_build_object('eligible_parrain_id', p_eligible), jsonb_build_object('reason', p_reason));
  RETURN jsonb_build_object('changed', true);
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_apply_distribution(
  p_campaign UUID, p_items JSONB, p_admin UUID, p_proposal JSONB DEFAULT NULL
) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_c     public.selection_campaigns%ROWTYPE;
  v_item  JSONB;
  v_f     UUID;
  v_e     UUID;
  v_edit  BOOLEAN;
  v_n     INTEGER := 0;
BEGIN
  SELECT * INTO v_c FROM public.selection_campaigns WHERE id = p_campaign FOR UPDATE;
  IF NOT FOUND OR v_c.status <> 'RESOLUTION' THEN
    RAISE EXCEPTION 'La répartition ne s''applique qu''en phase Résolution.';
  END IF;

  -- Tout ou rien : toute violation (plafond, famille, doublon) annule l'ensemble
  FOR v_item IN SELECT * FROM jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) LOOP
    v_f := (v_item ->> 'filleul_id')::uuid;
    v_e := (v_item ->> 'eligible_parrain_id')::uuid;
    v_edit := coalesce((v_item ->> 'edited')::boolean, false);
    INSERT INTO public.campaign_allocations (campaign_id, filleul_id, eligible_parrain_id, source, created_by, reason)
    VALUES (p_campaign, v_f, v_e,
            CASE WHEN v_edit THEN 'ADMIN_MANUAL' ELSE 'AUTO_PROPOSAL' END, p_admin,
            CASE WHEN v_edit THEN 'Proposition automatique modifiée par l''administrateur' ELSE 'Répartition automatique validée' END);
    PERFORM public._campaign_sync_prefs(p_campaign, v_f, v_e, p_admin);
    PERFORM public._campaign_hist(p_campaign, v_f, NULL, v_e, 'AUTO_ALLOCATED',
      CASE WHEN v_edit THEN 'Proposition automatique modifiée manuellement' ELSE 'Répartition automatique des filleuls restants' END, p_admin);
    v_n := v_n + 1;
  END LOOP;

  PERFORM public._campaign_audit(p_admin, 'DISTRIBUTION_APPLIED', 'campaign', p_campaign,
    jsonb_build_object('applied', v_n), jsonb_build_object('proposal', p_proposal, 'applied_items', p_items));
  RETURN jsonb_build_object('applied', v_n);
END;
$$;

-- ----------------------------------------------------------------------------
-- 14. Statistiques et rapport de validation (calculés, jamais fictifs)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.campaign_overview(p_campaign UUID)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_max INTEGER;
  v_fam TEXT;
  v_res JSONB := '{}'::jsonb;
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
    SELECT count(DISTINCT pr.filleul_id) INTO v_req FROM public.parrain_preferences pr
      JOIN public.eligible_parrains e ON e.id = pr.eligible_parrain_id
      WHERE pr.campaign_id = p_campaign AND pr.status IN ('ACTIVE','RETAINED') AND e.family = v_fam;
    SELECT count(*) INTO v_alloc FROM public.campaign_allocations a
      JOIN public.eligible_parrains e ON e.id = a.eligible_parrain_id
      WHERE a.campaign_id = p_campaign AND e.family = v_fam;
    SELECT count(*) INTO v_conf FROM (
      SELECT pr.filleul_id FROM public.parrain_preferences pr
      JOIN public.eligible_parrains e ON e.id = pr.eligible_parrain_id
      WHERE pr.campaign_id = p_campaign AND pr.status = 'ACTIVE' AND e.family = v_fam
        AND NOT EXISTS (SELECT 1 FROM public.campaign_allocations a WHERE a.campaign_id = p_campaign AND a.filleul_id = pr.filleul_id)
      GROUP BY pr.filleul_id HAVING count(*) > 1) c;
    SELECT count(*) INTO v_zero FROM public.eligible_parrains e
      WHERE e.campaign_id = p_campaign AND e.status = 'ACTIVE' AND e.family = v_fam
        AND NOT EXISTS (SELECT 1 FROM public.campaign_allocations a WHERE a.eligible_parrain_id = e.id);
    SELECT count(*) INTO v_full FROM public.eligible_parrains e
      WHERE e.campaign_id = p_campaign AND e.status = 'ACTIVE' AND e.family = v_fam
        AND (SELECT count(*) FROM public.campaign_allocations a WHERE a.eligible_parrain_id = e.id) >= v_max;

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
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_max INTEGER;
  v_fam TEXT;
  v_p INTEGER; v_f INTEGER; v_alloc INTEGER; v_zero INTEGER; v_over INTEGER; v_unalloc INTEGER;
  v_errs JSONB; v_all JSONB := '[]'::jsonb; v_fams JSONB := '{}'::jsonb;
BEGIN
  SELECT max_filleuls_per_parrain INTO v_max FROM public.selection_campaigns WHERE id = p_campaign;
  IF NOT FOUND THEN RETURN NULL; END IF;

  FOREACH v_fam IN ARRAY ARRAY['GI','GRT'] LOOP
    v_errs := '[]'::jsonb;
    SELECT count(*) INTO v_p FROM public.eligible_parrains WHERE campaign_id = p_campaign AND status = 'ACTIVE' AND family = v_fam;
    SELECT count(*) INTO v_f FROM public.participants WHERE role = 'FILLEUL' AND family = v_fam;
    SELECT count(*) INTO v_alloc FROM public.campaign_allocations a
      JOIN public.participants f ON f.id = a.filleul_id
      WHERE a.campaign_id = p_campaign AND f.family = v_fam;
    SELECT count(*) INTO v_zero FROM public.eligible_parrains e
      WHERE e.campaign_id = p_campaign AND e.status = 'ACTIVE' AND e.family = v_fam
        AND NOT EXISTS (SELECT 1 FROM public.campaign_allocations a WHERE a.eligible_parrain_id = e.id);
    SELECT count(*) INTO v_over FROM public.eligible_parrains e
      WHERE e.campaign_id = p_campaign AND e.status = 'ACTIVE' AND e.family = v_fam
        AND (SELECT count(*) FROM public.campaign_allocations a WHERE a.eligible_parrain_id = e.id) > v_max;
    v_unalloc := v_f - v_alloc;

    IF v_p = 0 AND v_f = 0 THEN
      NULL; -- famille vide : rien à contrôler
    ELSE
      IF v_p = 0 THEN
        v_errs := v_errs || to_jsonb(format('%s : aucun parrain autorisé alors que %s filleul(s) existent.', v_fam, v_f));
      ELSIF v_f < v_p THEN
        v_errs := v_errs || to_jsonb(format('%s : impossible de donner au moins un filleul à chaque parrain — %s parrains autorisés pour seulement %s filleuls (P ≤ F non respecté, il manque %s filleul(s)).', v_fam, v_p, v_f, v_p - v_f));
      END IF;
      IF v_p > 0 AND v_f > v_max * v_p THEN
        v_errs := v_errs || to_jsonb(format('%s : impossible de placer tous les filleuls avec un maximum de %s par parrain — %s filleuls pour %s parrains (F ≤ %s×P non respecté). Il faut au moins %s parrains : ajoutez-en %s ou réduisez le nombre de filleuls.', v_fam, v_max, v_f, v_p, v_max, ceil(v_f::numeric / v_max)::int, ceil(v_f::numeric / v_max)::int - v_p));
      END IF;
      IF v_zero > 0 THEN
        v_errs := v_errs || to_jsonb(format('%s : %s parrain(s) sans aucun filleul.', v_fam, v_zero));
      END IF;
      IF v_over > 0 THEN
        v_errs := v_errs || to_jsonb(format('%s : %s parrain(s) dépassent %s filleuls.', v_fam, v_over, v_max));
      END IF;
      IF v_unalloc > 0 THEN
        v_errs := v_errs || to_jsonb(format('%s : %s filleul(s) restent sans parrain.', v_fam, v_unalloc));
      END IF;
    END IF;

    v_fams := v_fams || jsonb_build_object(v_fam, jsonb_build_object(
      'parrains', v_p, 'filleuls', v_f, 'allocated', v_alloc, 'parrains_zero', v_zero,
      'parrains_over_cap', v_over, 'unallocated', v_unalloc,
      'feasible', (v_p <= v_f AND v_f <= v_max * v_p),
      'errors', v_errs));
    v_all := v_all || v_errs;
  END LOOP;

  RETURN jsonb_build_object('ready', jsonb_array_length(v_all) = 0, 'errors', v_all, 'families', v_fams);
END;
$$;

-- ----------------------------------------------------------------------------
-- 15. Validation finale transactionnelle
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_finalize_campaign(p_campaign UUID, p_admin UUID)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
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
      AND a.filleul_id IN (SELECT filleul_id FROM public.campaign_allocations WHERE campaign_id = p_campaign);

  -- 1. Archivage (jamais de suppression) des attributions précédentes
  UPDATE public.assignments
  SET status = 'REASSIGNED', ended_at = now(), ended_by = p_admin,
      change_reason = 'Remplacée par la campagne « ' || v_c.name || ' »'
  WHERE id IN (SELECT id FROM _prev_assign);

  -- 2. Création des attributions définitives
  CREATE TEMP TABLE _new_assign (id UUID, filleul_id UUID, parrain_id UUID) ON COMMIT DROP;

  WITH ins AS (
    INSERT INTO public.assignments (filleul_id, parrain_id, parrain_phone_raw, parrain_phone_normalized,
                                    matching_status, status, created_by, change_reason, campaign_id)
    SELECT al.filleul_id, ep.participant_id, coalesce(pp.phone_raw, pp.phone), pp.normalized_phone,
           'CAMPAIGN', 'ACTIVE', p_admin, 'Campagne « ' || v_c.name || ' » (' || al.source || ')', p_campaign
    FROM public.campaign_allocations al
    JOIN public.eligible_parrains ep ON ep.id = al.eligible_parrain_id
    JOIN public.participants pp ON pp.id = ep.participant_id
    WHERE al.campaign_id = p_campaign
    RETURNING id, filleul_id, parrain_id
  )
  INSERT INTO _new_assign SELECT * FROM ins;

  SELECT count(*) INTO v_n FROM _new_assign;

  -- 3. Historique complet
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

  UPDATE public.selection_campaigns SET status = 'FINALIZED', finalized_at = now() WHERE id = p_campaign;

  PERFORM public._campaign_audit(p_admin, 'CAMPAIGN_FINALIZED', 'campaign', p_campaign,
    jsonb_build_object('assignments_created', v_n), NULL);
  RETURN jsonb_build_object('assignments_created', v_n);
END;
$$;

-- ----------------------------------------------------------------------------
-- 16. Droits d'exécution : service_role uniquement
-- ----------------------------------------------------------------------------
DO $$
DECLARE r RECORD;
BEGIN
  FOR r IN
    SELECT p.oid::regprocedure AS sig
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND (p.proname LIKE 'admin\_%' ESCAPE '\' OR p.proname LIKE 'parrain\_%' ESCAPE '\'
           OR p.proname LIKE 'campaign\_%' ESCAPE '\' OR p.proname LIKE '\_campaign\_%' ESCAPE '\')
      AND p.proname NOT IN ('admin_reassign_filleul','admin_revoke_assignment','admin_bulk_assign_filleuls')
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', r.sig);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', r.sig);
  END LOOP;
END $$;
