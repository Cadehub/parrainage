-- ============================================================================
-- Migration 003: Real Data Model, Non-Unique/Nullable Fields, Unmatched Parrains
--                & Mandatory Structured Assignment History
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Adapt public.participants for incomplete profiles & shared phone numbers
-- ----------------------------------------------------------------------------
ALTER TABLE public.participants
  DROP CONSTRAINT IF EXISTS participants_normalized_phone_key,
  DROP CONSTRAINT IF EXISTS participants_full_name_check,
  DROP CONSTRAINT IF EXISTS participants_normalized_name_check,
  DROP CONSTRAINT IF EXISTS participants_phone_check,
  DROP CONSTRAINT IF EXISTS participants_normalized_phone_check,
  DROP CONSTRAINT IF EXISTS participants_filiere_check,
  DROP CONSTRAINT IF EXISTS participants_niveau_check,
  DROP CONSTRAINT IF EXISTS participants_langue_check;

DROP INDEX IF EXISTS public.participants_normalized_phone_key;

ALTER TABLE public.participants
  ALTER COLUMN full_name DROP NOT NULL,
  ALTER COLUMN normalized_name DROP NOT NULL,
  ALTER COLUMN phone DROP NOT NULL,
  ALTER COLUMN normalized_phone DROP NOT NULL,
  ALTER COLUMN filiere DROP NOT NULL,
  ALTER COLUMN niveau DROP NOT NULL,
  ALTER COLUMN langue DROP NOT NULL;

ALTER TABLE public.participants
  ADD COLUMN IF NOT EXISTS phone_raw TEXT NULL,
  ADD COLUMN IF NOT EXISTS secondary_normalized_phones TEXT[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS is_ambiguous BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS ambiguity_note TEXT NULL,
  ADD COLUMN IF NOT EXISTS source_file TEXT NULL;

UPDATE public.participants
SET phone_raw = phone
WHERE phone_raw IS NULL AND phone IS NOT NULL;

ALTER TABLE public.participants
  DROP CONSTRAINT IF EXISTS chk_participants_full_name,
  DROP CONSTRAINT IF EXISTS chk_participants_normalized_name,
  DROP CONSTRAINT IF EXISTS chk_participants_phone,
  DROP CONSTRAINT IF EXISTS chk_participants_normalized_phone,
  DROP CONSTRAINT IF EXISTS chk_participants_filiere,
  DROP CONSTRAINT IF EXISTS chk_participants_niveau,
  DROP CONSTRAINT IF EXISTS chk_participants_langue,
  DROP CONSTRAINT IF EXISTS chk_participants_has_identity;

ALTER TABLE public.participants
  ADD CONSTRAINT chk_participants_full_name
    CHECK (full_name IS NULL OR char_length(trim(full_name)) >= 2),
  ADD CONSTRAINT chk_participants_normalized_name
    CHECK (normalized_name IS NULL OR char_length(trim(normalized_name)) >= 1),
  ADD CONSTRAINT chk_participants_phone
    CHECK (phone IS NULL OR char_length(trim(phone)) >= 1),
  ADD CONSTRAINT chk_participants_normalized_phone
    CHECK (normalized_phone IS NULL OR char_length(trim(normalized_phone)) >= 8),
  ADD CONSTRAINT chk_participants_filiere
    CHECK (filiere IS NULL OR char_length(trim(filiere)) >= 1),
  ADD CONSTRAINT chk_participants_niveau
    CHECK (niveau IS NULL OR char_length(trim(niveau)) >= 1),
  ADD CONSTRAINT chk_participants_langue
    CHECK (langue IS NULL OR langue IN ('FR', 'EN')),
  ADD CONSTRAINT chk_participants_has_identity
    CHECK (
      (full_name IS NOT NULL AND char_length(trim(full_name)) >= 2)
      OR (phone IS NOT NULL AND char_length(trim(phone)) >= 1)
      OR (phone_raw IS NOT NULL AND char_length(trim(phone_raw)) >= 1)
    );

CREATE INDEX IF NOT EXISTS idx_participants_secondary_phones
  ON public.participants USING gin (secondary_normalized_phones);

CREATE INDEX IF NOT EXISTS idx_participants_is_ambiguous
  ON public.participants (is_ambiguous)
  WHERE is_ambiguous = true;

-- ----------------------------------------------------------------------------
-- 2. Adapt public.assignments for unmatched/ambiguous parrains & archiving
-- ----------------------------------------------------------------------------
ALTER TABLE public.assignments
  ALTER COLUMN parrain_id DROP NOT NULL;

ALTER TABLE public.assignments
  ADD COLUMN IF NOT EXISTS parrain_phone_raw TEXT NULL,
  ADD COLUMN IF NOT EXISTS parrain_phone_normalized TEXT NULL,
  ADD COLUMN IF NOT EXISTS matching_status TEXT NOT NULL DEFAULT 'MATCHED',
  ADD COLUMN IF NOT EXISTS matching_notes TEXT NULL,
  ADD COLUMN IF NOT EXISTS ended_at TIMESTAMPTZ NULL,
  ADD COLUMN IF NOT EXISTS ended_by UUID NULL REFERENCES public.admin_profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS change_reason TEXT NULL;

ALTER TABLE public.assignments
  DROP CONSTRAINT IF EXISTS chk_assignments_no_self,
  DROP CONSTRAINT IF EXISTS chk_assignments_matching_status,
  DROP CONSTRAINT IF EXISTS chk_assignments_has_parrain_target;

ALTER TABLE public.assignments
  ADD CONSTRAINT chk_assignments_no_self
    CHECK (parrain_id IS NULL OR filleul_id <> parrain_id),
  ADD CONSTRAINT chk_assignments_matching_status
    CHECK (matching_status IN ('MATCHED', 'UNMATCHED_PHONE', 'AMBIGUOUS_PHONE', 'MANUAL')),
  ADD CONSTRAINT chk_assignments_has_parrain_target
    CHECK (
      parrain_id IS NOT NULL
      OR (parrain_phone_raw IS NOT NULL AND char_length(trim(parrain_phone_raw)) > 0)
    );

CREATE INDEX IF NOT EXISTS idx_assignments_parrain_phone_norm
  ON public.assignments (parrain_phone_normalized)
  WHERE status = 'ACTIVE';

CREATE INDEX IF NOT EXISTS idx_assignments_matching_status
  ON public.assignments (matching_status)
  WHERE status = 'ACTIVE';

CREATE INDEX IF NOT EXISTS idx_assignments_ended_by
  ON public.assignments (ended_by);

-- Update role validation trigger to allow parrain_id IS NULL when parrain_phone_raw is used
CREATE OR REPLACE FUNCTION public.validate_assignment_roles()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_filleul_role TEXT;
  v_parrain_role TEXT;
BEGIN
  SELECT role INTO v_filleul_role FROM public.participants WHERE id = NEW.filleul_id;

  IF v_filleul_role IS NULL THEN
    RAISE EXCEPTION 'Filleul introuvable (%).', NEW.filleul_id;
  END IF;

  IF v_filleul_role <> 'FILLEUL' THEN
    RAISE EXCEPTION 'Le participant % n''a pas le rôle FILLEUL.', NEW.filleul_id;
  END IF;

  IF NEW.parrain_id IS NOT NULL THEN
    SELECT role INTO v_parrain_role FROM public.participants WHERE id = NEW.parrain_id;
    IF v_parrain_role IS NULL THEN
      RAISE EXCEPTION 'Parrain introuvable (%).', NEW.parrain_id;
    END IF;
    IF v_parrain_role <> 'PARRAIN' THEN
      RAISE EXCEPTION 'Le participant % n''a pas le rôle PARRAIN.', NEW.parrain_id;
    END IF;
  ELSIF NEW.parrain_phone_raw IS NULL OR char_length(trim(NEW.parrain_phone_raw)) = 0 THEN
    RAISE EXCEPTION 'Une attribution doit référencer un profil parrain ou le numéro original du parrain.';
  END IF;

  RETURN NEW;
END;
$$;

-- ----------------------------------------------------------------------------
-- 3. Dedicated relational assignment_history table (Mandatory traceability)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.assignment_history (
  id                     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  filleul_id             UUID NOT NULL REFERENCES public.participants(id) ON DELETE RESTRICT,
  previous_assignment_id UUID NULL REFERENCES public.assignments(id) ON DELETE SET NULL,
  new_assignment_id      UUID NULL REFERENCES public.assignments(id) ON DELETE SET NULL,
  previous_parrain_id    UUID NULL REFERENCES public.participants(id) ON DELETE SET NULL,
  previous_parrain_name  TEXT NULL,
  previous_parrain_phone TEXT NULL,
  new_parrain_id         UUID NULL REFERENCES public.participants(id) ON DELETE SET NULL,
  new_parrain_name       TEXT NULL,
  new_parrain_phone      TEXT NULL,
  action                 TEXT NOT NULL
                         CHECK (action IN ('INITIAL_IMPORT', 'CREATED', 'REASSIGNED', 'REVOKED', 'BULK_CREATED', 'BULK_REASSIGNED')),
  reason                 TEXT NULL,
  admin_id               UUID NULL REFERENCES public.admin_profiles(id) ON DELETE SET NULL,
  changed_at             TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_assignment_history_changed_at
  ON public.assignment_history (changed_at DESC);
CREATE INDEX IF NOT EXISTS idx_assignment_history_filleul
  ON public.assignment_history (filleul_id, changed_at DESC);
CREATE INDEX IF NOT EXISTS idx_assignment_history_prev_assign
  ON public.assignment_history (previous_assignment_id);
CREATE INDEX IF NOT EXISTS idx_assignment_history_new_assign
  ON public.assignment_history (new_assignment_id);
CREATE INDEX IF NOT EXISTS idx_assignment_history_prev_parrain
  ON public.assignment_history (previous_parrain_id);
CREATE INDEX IF NOT EXISTS idx_assignment_history_new_parrain
  ON public.assignment_history (new_parrain_id);
CREATE INDEX IF NOT EXISTS idx_assignment_history_admin
  ON public.assignment_history (admin_id);

ALTER TABLE public.assignment_history ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS assignment_history_admin_select ON public.assignment_history;
CREATE POLICY assignment_history_admin_select
  ON public.assignment_history FOR SELECT
  TO authenticated
  USING (public.is_active_admin());

DROP POLICY IF EXISTS assignment_history_admin_insert ON public.assignment_history;
CREATE POLICY assignment_history_admin_insert
  ON public.assignment_history FOR INSERT
  TO authenticated
  WITH CHECK (public.can_admin_write());

GRANT SELECT, INSERT ON public.assignment_history TO authenticated;
GRANT ALL ON public.assignment_history TO service_role;

-- ----------------------------------------------------------------------------
-- 4. Upgraded Transactional RPCs (with reason, parrain phone snapshot & history)
-- ----------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.admin_reassign_filleul(UUID, UUID, UUID);
DROP FUNCTION IF EXISTS public.admin_revoke_assignment(UUID, UUID);
DROP FUNCTION IF EXISTS public.admin_bulk_assign_filleuls(UUID[], UUID, UUID, BOOLEAN);

CREATE OR REPLACE FUNCTION public.admin_reassign_filleul(
  p_filleul_id             UUID,
  p_new_parrain_id         UUID,
  p_admin_id               UUID,
  p_reason                 TEXT DEFAULT NULL,
  p_new_parrain_phone_raw  TEXT DEFAULT NULL,
  p_new_parrain_phone_norm TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_old_assignment public.assignments%ROWTYPE;
  v_new_assignment public.assignments%ROWTYPE;
  v_old_parrain    public.participants%ROWTYPE;
  v_new_parrain    public.participants%ROWTYPE;
  v_had_existing   BOOLEAN := false;
  v_action         TEXT;
  v_hist_action    TEXT;
  v_clean_reason   TEXT := NULLIF(trim(COALESCE(p_reason, '')), '');
  v_target_raw     TEXT;
  v_target_norm    TEXT;
  v_match_status   TEXT;
BEGIN
  IF COALESCE(auth.role(), current_user) <> 'service_role' AND NOT public.can_admin_write() THEN
    RAISE EXCEPTION 'Accès refusé : droits administrateur requis.';
  END IF;

  IF p_new_parrain_id IS NOT NULL AND p_filleul_id = p_new_parrain_id THEN
    RAISE EXCEPTION 'Un participant ne peut pas être attribué à lui-même.';
  END IF;

  IF p_new_parrain_id IS NOT NULL THEN
    SELECT * INTO v_new_parrain FROM public.participants WHERE id = p_new_parrain_id;
    IF NOT FOUND OR v_new_parrain.role <> 'PARRAIN' THEN
      RAISE EXCEPTION 'Parrain introuvable ou rôle invalide (%).', p_new_parrain_id;
    END IF;
    v_target_raw := COALESCE(NULLIF(trim(COALESCE(p_new_parrain_phone_raw, '')), ''), v_new_parrain.phone_raw, v_new_parrain.phone);
    v_target_norm := COALESCE(NULLIF(trim(COALESCE(p_new_parrain_phone_norm, '')), ''), v_new_parrain.normalized_phone);
    v_match_status := 'MANUAL';
  ELSE
    v_target_raw := NULLIF(trim(COALESCE(p_new_parrain_phone_raw, '')), '');
    v_target_norm := NULLIF(trim(COALESCE(p_new_parrain_phone_norm, '')), '');
    IF v_target_raw IS NULL THEN
      RAISE EXCEPTION 'Veuillez sélectionner un parrain ou fournir son numéro de téléphone.';
    END IF;
    v_match_status := 'UNMATCHED_PHONE';
  END IF;

  SELECT * INTO v_old_assignment
  FROM public.assignments
  WHERE filleul_id = p_filleul_id
    AND status = 'ACTIVE'
  FOR UPDATE;

  IF FOUND THEN
    v_had_existing := true;
    IF v_old_assignment.parrain_id IS NOT NULL THEN
      SELECT * INTO v_old_parrain FROM public.participants WHERE id = v_old_assignment.parrain_id;
    END IF;

    IF (p_new_parrain_id IS NOT NULL AND v_old_assignment.parrain_id = p_new_parrain_id)
       OR (p_new_parrain_id IS NULL AND v_old_assignment.parrain_id IS NULL AND v_old_assignment.parrain_phone_raw = v_target_raw) THEN
      RETURN jsonb_build_object(
        'changed', false,
        'assignment_id', v_old_assignment.id,
        'previous_parrain_id', v_old_assignment.parrain_id,
        'new_parrain_id', p_new_parrain_id
      );
    END IF;

    UPDATE public.assignments
    SET status = 'REASSIGNED',
        ended_at = now(),
        ended_by = p_admin_id,
        change_reason = COALESCE(v_clean_reason, change_reason),
        updated_at = now()
    WHERE id = v_old_assignment.id;

    v_action := 'ASSIGNMENT_REASSIGNED';
    v_hist_action := 'REASSIGNED';
  ELSE
    v_action := 'ASSIGNMENT_CREATED';
    v_hist_action := 'CREATED';
  END IF;

  INSERT INTO public.assignments (
    filleul_id,
    parrain_id,
    parrain_phone_raw,
    parrain_phone_normalized,
    matching_status,
    status,
    created_by,
    change_reason
  ) VALUES (
    p_filleul_id,
    p_new_parrain_id,
    v_target_raw,
    v_target_norm,
    v_match_status,
    'ACTIVE',
    p_admin_id,
    v_clean_reason
  )
  RETURNING * INTO v_new_assignment;

  INSERT INTO public.assignment_history (
    filleul_id,
    previous_assignment_id,
    new_assignment_id,
    previous_parrain_id,
    previous_parrain_name,
    previous_parrain_phone,
    new_parrain_id,
    new_parrain_name,
    new_parrain_phone,
    action,
    reason,
    admin_id
  ) VALUES (
    p_filleul_id,
    CASE WHEN v_had_existing THEN v_old_assignment.id ELSE NULL END,
    v_new_assignment.id,
    CASE WHEN v_had_existing THEN v_old_assignment.parrain_id ELSE NULL END,
    CASE WHEN v_had_existing THEN v_old_parrain.full_name ELSE NULL END,
    CASE WHEN v_had_existing THEN COALESCE(v_old_assignment.parrain_phone_raw, v_old_parrain.phone) ELSE NULL END,
    p_new_parrain_id,
    CASE WHEN p_new_parrain_id IS NOT NULL THEN v_new_parrain.full_name ELSE NULL END,
    v_target_raw,
    v_hist_action,
    v_clean_reason,
    p_admin_id
  );

  INSERT INTO public.audit_logs (
    admin_id, action, entity_type, entity_id, previous_values, new_values, metadata
  ) VALUES (
    p_admin_id,
    v_action,
    'assignment',
    v_new_assignment.id,
    CASE WHEN v_had_existing THEN
      jsonb_build_object(
        'assignment_id', v_old_assignment.id,
        'filleul_id', v_old_assignment.filleul_id,
        'parrain_id', v_old_assignment.parrain_id,
        'parrain_name', v_old_parrain.full_name,
        'parrain_phone', COALESCE(v_old_assignment.parrain_phone_raw, v_old_parrain.phone),
        'status', 'ACTIVE'
      )
    ELSE NULL END,
    jsonb_build_object(
      'assignment_id', v_new_assignment.id,
      'filleul_id', v_new_assignment.filleul_id,
      'parrain_id', v_new_assignment.parrain_id,
      'parrain_name', CASE WHEN p_new_parrain_id IS NOT NULL THEN v_new_parrain.full_name ELSE NULL END,
      'parrain_phone', v_target_raw,
      'status', v_new_assignment.status
    ),
    CASE WHEN v_clean_reason IS NOT NULL THEN jsonb_build_object('reason', v_clean_reason) ELSE NULL END
  );

  RETURN jsonb_build_object(
    'changed', true,
    'action', v_action,
    'assignment_id', v_new_assignment.id,
    'previous_parrain_id', CASE WHEN v_had_existing THEN v_old_assignment.parrain_id ELSE NULL END,
    'new_parrain_id', v_new_assignment.parrain_id
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_revoke_assignment(
  p_assignment_id UUID,
  p_admin_id      UUID,
  p_reason        TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_existing     public.assignments%ROWTYPE;
  v_old_parrain  public.participants%ROWTYPE;
  v_clean_reason TEXT := NULLIF(trim(COALESCE(p_reason, '')), '');
BEGIN
  IF COALESCE(auth.role(), current_user) <> 'service_role' AND NOT public.can_admin_write() THEN
    RAISE EXCEPTION 'Accès refusé : droits administrateur requis.';
  END IF;

  SELECT * INTO v_existing
  FROM public.assignments
  WHERE id = p_assignment_id
    AND status = 'ACTIVE'
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Attribution active introuvable.';
  END IF;

  IF v_existing.parrain_id IS NOT NULL THEN
    SELECT * INTO v_old_parrain FROM public.participants WHERE id = v_existing.parrain_id;
  END IF;

  UPDATE public.assignments
  SET status = 'REVOKED',
      ended_at = now(),
      ended_by = p_admin_id,
      change_reason = COALESCE(v_clean_reason, change_reason),
      updated_at = now()
  WHERE id = v_existing.id;

  INSERT INTO public.assignment_history (
    filleul_id,
    previous_assignment_id,
    new_assignment_id,
    previous_parrain_id,
    previous_parrain_name,
    previous_parrain_phone,
    new_parrain_id,
    new_parrain_name,
    new_parrain_phone,
    action,
    reason,
    admin_id
  ) VALUES (
    v_existing.filleul_id,
    v_existing.id,
    NULL,
    v_existing.parrain_id,
    v_old_parrain.full_name,
    COALESCE(v_existing.parrain_phone_raw, v_old_parrain.phone),
    NULL,
    NULL,
    NULL,
    'REVOKED',
    v_clean_reason,
    p_admin_id
  );

  INSERT INTO public.audit_logs (
    admin_id, action, entity_type, entity_id, previous_values, new_values, metadata
  ) VALUES (
    p_admin_id,
    'ASSIGNMENT_REVOKED',
    'assignment',
    v_existing.id,
    jsonb_build_object(
      'filleul_id', v_existing.filleul_id,
      'parrain_id', v_existing.parrain_id,
      'parrain_name', v_old_parrain.full_name,
      'parrain_phone', COALESCE(v_existing.parrain_phone_raw, v_old_parrain.phone),
      'status', 'ACTIVE'
    ),
    jsonb_build_object(
      'filleul_id', v_existing.filleul_id,
      'parrain_id', v_existing.parrain_id,
      'status', 'REVOKED'
    ),
    CASE WHEN v_clean_reason IS NOT NULL THEN jsonb_build_object('reason', v_clean_reason) ELSE NULL END
  );

  RETURN jsonb_build_object(
    'revoked', true,
    'assignment_id', v_existing.id
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_bulk_assign_filleuls(
  p_filleul_ids UUID[],
  p_parrain_id  UUID,
  p_admin_id    UUID,
  p_overwrite   BOOLEAN DEFAULT false,
  p_reason      TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_fid            UUID;
  v_existing       public.assignments%ROWTYPE;
  v_old_parrain    public.participants%ROWTYPE;
  v_new_parrain    public.participants%ROWTYPE;
  v_had_existing   BOOLEAN;
  v_new_id         UUID;
  v_assigned_count INTEGER := 0;
  v_skipped_count  INTEGER := 0;
  v_clean_reason   TEXT := NULLIF(trim(COALESCE(p_reason, '')), '');
BEGIN
  IF COALESCE(auth.role(), current_user) <> 'service_role' AND NOT public.can_admin_write() THEN
    RAISE EXCEPTION 'Accès refusé : droits administrateur requis.';
  END IF;

  IF array_length(p_filleul_ids, 1) IS NULL THEN
    RAISE EXCEPTION 'Aucun filleul sélectionné.';
  END IF;

  SELECT * INTO v_new_parrain FROM public.participants WHERE id = p_parrain_id;
  IF NOT FOUND OR v_new_parrain.role <> 'PARRAIN' THEN
    RAISE EXCEPTION 'Parrain introuvable ou rôle invalide (%).', p_parrain_id;
  END IF;

  FOREACH v_fid IN ARRAY p_filleul_ids LOOP
    IF v_fid = p_parrain_id THEN
      RAISE EXCEPTION 'Auto-attribution interdite (%).', v_fid;
    END IF;

    v_had_existing := false;
    v_old_parrain := NULL;

    SELECT * INTO v_existing
    FROM public.assignments
    WHERE filleul_id = v_fid AND status = 'ACTIVE'
    FOR UPDATE;

    IF FOUND THEN
      v_had_existing := true;
      IF NOT p_overwrite OR v_existing.parrain_id = p_parrain_id THEN
        v_skipped_count := v_skipped_count + 1;
        CONTINUE;
      END IF;

      IF v_existing.parrain_id IS NOT NULL THEN
        SELECT * INTO v_old_parrain FROM public.participants WHERE id = v_existing.parrain_id;
      END IF;

      UPDATE public.assignments
      SET status = 'REASSIGNED',
          ended_at = now(),
          ended_by = p_admin_id,
          change_reason = COALESCE(v_clean_reason, change_reason),
          updated_at = now()
      WHERE id = v_existing.id;
    END IF;

    INSERT INTO public.assignments (
      filleul_id,
      parrain_id,
      parrain_phone_raw,
      parrain_phone_normalized,
      matching_status,
      status,
      created_by,
      change_reason
    ) VALUES (
      v_fid,
      p_parrain_id,
      COALESCE(v_new_parrain.phone_raw, v_new_parrain.phone),
      v_new_parrain.normalized_phone,
      'MANUAL',
      'ACTIVE',
      p_admin_id,
      v_clean_reason
    )
    RETURNING id INTO v_new_id;

    INSERT INTO public.assignment_history (
      filleul_id,
      previous_assignment_id,
      new_assignment_id,
      previous_parrain_id,
      previous_parrain_name,
      previous_parrain_phone,
      new_parrain_id,
      new_parrain_name,
      new_parrain_phone,
      action,
      reason,
      admin_id
    ) VALUES (
      v_fid,
      CASE WHEN v_had_existing THEN v_existing.id ELSE NULL END,
      v_new_id,
      CASE WHEN v_had_existing THEN v_existing.parrain_id ELSE NULL END,
      CASE WHEN v_had_existing THEN v_old_parrain.full_name ELSE NULL END,
      CASE WHEN v_had_existing THEN COALESCE(v_existing.parrain_phone_raw, v_old_parrain.phone) ELSE NULL END,
      p_parrain_id,
      v_new_parrain.full_name,
      COALESCE(v_new_parrain.phone_raw, v_new_parrain.phone),
      CASE WHEN v_had_existing THEN 'BULK_REASSIGNED' ELSE 'BULK_CREATED' END,
      v_clean_reason,
      p_admin_id
    );

    INSERT INTO public.audit_logs (
      admin_id, action, entity_type, entity_id, previous_values, new_values, metadata
    ) VALUES (
      p_admin_id,
      CASE WHEN v_had_existing THEN 'ASSIGNMENT_BULK_REASSIGNED' ELSE 'ASSIGNMENT_BULK_CREATED' END,
      'assignment',
      v_new_id,
      CASE WHEN v_had_existing THEN
        jsonb_build_object(
          'filleul_id', v_existing.filleul_id,
          'parrain_id', v_existing.parrain_id,
          'parrain_name', v_old_parrain.full_name,
          'parrain_phone', COALESCE(v_existing.parrain_phone_raw, v_old_parrain.phone)
        )
      ELSE NULL END,
      jsonb_build_object(
        'filleul_id', v_fid,
        'parrain_id', p_parrain_id,
        'parrain_name', v_new_parrain.full_name,
        'parrain_phone', COALESCE(v_new_parrain.phone_raw, v_new_parrain.phone)
      ),
      CASE WHEN v_clean_reason IS NOT NULL THEN jsonb_build_object('reason', v_clean_reason) ELSE NULL END
    );

    v_assigned_count := v_assigned_count + 1;
  END LOOP;

  RETURN jsonb_build_object(
    'assigned', v_assigned_count,
    'skipped', v_skipped_count
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_reassign_filleul(UUID, UUID, UUID, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_reassign_filleul(UUID, UUID, UUID, TEXT, TEXT, TEXT) TO service_role;

REVOKE ALL ON FUNCTION public.admin_revoke_assignment(UUID, UUID, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_revoke_assignment(UUID, UUID, TEXT) TO service_role;

REVOKE ALL ON FUNCTION public.admin_bulk_assign_filleuls(UUID[], UUID, UUID, BOOLEAN, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_bulk_assign_filleuls(UUID[], UUID, UUID, BOOLEAN, TEXT) TO service_role;
