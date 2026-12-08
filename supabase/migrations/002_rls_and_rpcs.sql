-- ============================================================================
-- Migration 002: Row Level Security (RLS) & Transactional RPC Functions
-- ============================================================================

-- Helper: check if current authenticated JWT user is an active administrator
CREATE OR REPLACE FUNCTION public.is_active_admin()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.admin_profiles ap
    WHERE ap.user_id = auth.uid()
      AND ap.is_active = true
  );
$$;

-- Helper: check if current admin has write permissions (SUPER_ADMIN, ADMIN, EDITOR)
CREATE OR REPLACE FUNCTION public.can_admin_write()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.admin_profiles ap
    WHERE ap.user_id = auth.uid()
      AND ap.is_active = true
      AND ap.role IN ('SUPER_ADMIN', 'ADMIN', 'EDITOR')
  );
$$;

-- Helper: check if current admin is SUPER_ADMIN or ADMIN
CREATE OR REPLACE FUNCTION public.is_senior_admin()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.admin_profiles ap
    WHERE ap.user_id = auth.uid()
      AND ap.is_active = true
      AND ap.role IN ('SUPER_ADMIN', 'ADMIN')
  );
$$;

-- Helper: check if current admin is SUPER_ADMIN (SECURITY DEFINER prevents RLS recursion on admin_profiles)
CREATE OR REPLACE FUNCTION public.is_super_admin()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.admin_profiles ap
    WHERE ap.user_id = auth.uid()
      AND ap.is_active = true
      AND ap.role = 'SUPER_ADMIN'
  );
$$;

-- Enable RLS on ALL tables
ALTER TABLE public.participants ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.import_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.platform_settings ENABLE ROW LEVEL SECURITY;

-- Force RLS even for table owners where appropriate (service_role bypasses RLS in Supabase)
-- ----------------------------------------------------------------------------
-- participants: STRICTLY NO PUBLIC ACCESS (public lookups go through server API)
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS participants_admin_select ON public.participants;
CREATE POLICY participants_admin_select
  ON public.participants FOR SELECT
  TO authenticated
  USING (public.is_active_admin());

DROP POLICY IF EXISTS participants_admin_insert ON public.participants;
CREATE POLICY participants_admin_insert
  ON public.participants FOR INSERT
  TO authenticated
  WITH CHECK (public.can_admin_write());

DROP POLICY IF EXISTS participants_admin_update ON public.participants;
CREATE POLICY participants_admin_update
  ON public.participants FOR UPDATE
  TO authenticated
  USING (public.can_admin_write())
  WITH CHECK (public.can_admin_write());

DROP POLICY IF EXISTS participants_admin_delete ON public.participants;
CREATE POLICY participants_admin_delete
  ON public.participants FOR DELETE
  TO authenticated
  USING (public.is_senior_admin());

-- ----------------------------------------------------------------------------
-- assignments: STRICTLY NO PUBLIC ACCESS
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS assignments_admin_select ON public.assignments;
CREATE POLICY assignments_admin_select
  ON public.assignments FOR SELECT
  TO authenticated
  USING (public.is_active_admin());

DROP POLICY IF EXISTS assignments_admin_insert ON public.assignments;
CREATE POLICY assignments_admin_insert
  ON public.assignments FOR INSERT
  TO authenticated
  WITH CHECK (public.can_admin_write());

DROP POLICY IF EXISTS assignments_admin_update ON public.assignments;
CREATE POLICY assignments_admin_update
  ON public.assignments FOR UPDATE
  TO authenticated
  USING (public.can_admin_write())
  WITH CHECK (public.can_admin_write());

DROP POLICY IF EXISTS assignments_admin_delete ON public.assignments;
CREATE POLICY assignments_admin_delete
  ON public.assignments FOR DELETE
  TO authenticated
  USING (public.is_senior_admin());

-- ----------------------------------------------------------------------------
-- admin_profiles: admins can read their own profile; senior admins can list
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS admin_profiles_self_select ON public.admin_profiles;
CREATE POLICY admin_profiles_self_select
  ON public.admin_profiles FOR SELECT
  TO authenticated
  USING (user_id = auth.uid() OR public.is_senior_admin());

DROP POLICY IF EXISTS admin_profiles_super_write ON public.admin_profiles;
DROP POLICY IF EXISTS admin_profiles_super_insert ON public.admin_profiles;
CREATE POLICY admin_profiles_super_insert
  ON public.admin_profiles FOR INSERT
  TO authenticated
  WITH CHECK (public.is_super_admin());

DROP POLICY IF EXISTS admin_profiles_super_update ON public.admin_profiles;
CREATE POLICY admin_profiles_super_update
  ON public.admin_profiles FOR UPDATE
  TO authenticated
  USING (public.is_super_admin())
  WITH CHECK (public.is_super_admin());

DROP POLICY IF EXISTS admin_profiles_super_delete ON public.admin_profiles;
CREATE POLICY admin_profiles_super_delete
  ON public.admin_profiles FOR DELETE
  TO authenticated
  USING (public.is_super_admin());

-- ----------------------------------------------------------------------------
-- audit_logs: admins read; server/admins insert; NO UPDATE / NO DELETE
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS audit_logs_admin_select ON public.audit_logs;
CREATE POLICY audit_logs_admin_select
  ON public.audit_logs FOR SELECT
  TO authenticated
  USING (public.is_active_admin());

DROP POLICY IF EXISTS audit_logs_admin_insert ON public.audit_logs;
CREATE POLICY audit_logs_admin_insert
  ON public.audit_logs FOR INSERT
  TO authenticated
  WITH CHECK (public.is_active_admin());

-- ----------------------------------------------------------------------------
-- import_jobs: admins only
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS import_jobs_admin_select ON public.import_jobs;
CREATE POLICY import_jobs_admin_select
  ON public.import_jobs FOR SELECT
  TO authenticated
  USING (public.is_active_admin());

DROP POLICY IF EXISTS import_jobs_admin_insert ON public.import_jobs;
CREATE POLICY import_jobs_admin_insert
  ON public.import_jobs FOR INSERT
  TO authenticated
  WITH CHECK (public.can_admin_write());

DROP POLICY IF EXISTS import_jobs_admin_update ON public.import_jobs;
CREATE POLICY import_jobs_admin_update
  ON public.import_jobs FOR UPDATE
  TO authenticated
  USING (public.can_admin_write())
  WITH CHECK (public.can_admin_write());

-- ----------------------------------------------------------------------------
-- platform_settings: public read-only institutional settings; senior admin update
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS platform_settings_public_select ON public.platform_settings;
CREATE POLICY platform_settings_public_select
  ON public.platform_settings FOR SELECT
  TO anon, authenticated
  USING (true);

DROP POLICY IF EXISTS platform_settings_admin_update ON public.platform_settings;
CREATE POLICY platform_settings_admin_update
  ON public.platform_settings FOR UPDATE
  TO authenticated
  USING (public.is_senior_admin())
  WITH CHECK (public.is_senior_admin());

-- ============================================================================
-- Transactional RPCs for Atomic Assignment Operations
-- ============================================================================

-- 1. Atomic Reassignment (or initial assignment) of a single filleul
CREATE OR REPLACE FUNCTION public.admin_reassign_filleul(
  p_filleul_id     UUID,
  p_new_parrain_id UUID,
  p_admin_id       UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_old_assignment public.assignments%ROWTYPE;
  v_new_assignment public.assignments%ROWTYPE;
  v_had_existing   BOOLEAN := false;
  v_action         TEXT;
BEGIN
  IF COALESCE(auth.role(), current_user) <> 'service_role' AND NOT public.can_admin_write() THEN
    RAISE EXCEPTION 'Accès refusé : droits administrateur requis.';
  END IF;

  IF p_filleul_id = p_new_parrain_id THEN
    RAISE EXCEPTION 'Un participant ne peut pas être attribué à lui-même.';
  END IF;

  -- Lock current active assignment for this filleul if one exists
  SELECT * INTO v_old_assignment
  FROM public.assignments
  WHERE filleul_id = p_filleul_id
    AND status = 'ACTIVE'
  FOR UPDATE;

  IF FOUND THEN
    v_had_existing := true;
    IF v_old_assignment.parrain_id = p_new_parrain_id THEN
      RETURN jsonb_build_object(
        'changed', false,
        'assignment_id', v_old_assignment.id,
        'previous_parrain_id', v_old_assignment.parrain_id,
        'new_parrain_id', p_new_parrain_id
      );
    END IF;

    UPDATE public.assignments
    SET status = 'REASSIGNED', updated_at = now()
    WHERE id = v_old_assignment.id;

    v_action := 'ASSIGNMENT_REASSIGNED';
  ELSE
    v_action := 'ASSIGNMENT_CREATED';
  END IF;

  INSERT INTO public.assignments (filleul_id, parrain_id, status, created_by)
  VALUES (p_filleul_id, p_new_parrain_id, 'ACTIVE', p_admin_id)
  RETURNING * INTO v_new_assignment;

  INSERT INTO public.audit_logs (
    admin_id, action, entity_type, entity_id, previous_values, new_values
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
        'status', 'ACTIVE'
      )
    ELSE NULL END,
    jsonb_build_object(
      'assignment_id', v_new_assignment.id,
      'filleul_id', v_new_assignment.filleul_id,
      'parrain_id', v_new_assignment.parrain_id,
      'status', v_new_assignment.status
    )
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

-- 2. Atomic Revocation of an active assignment
CREATE OR REPLACE FUNCTION public.admin_revoke_assignment(
  p_assignment_id UUID,
  p_admin_id      UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_existing public.assignments%ROWTYPE;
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

  UPDATE public.assignments
  SET status = 'REVOKED', updated_at = now()
  WHERE id = v_existing.id;

  INSERT INTO public.audit_logs (
    admin_id, action, entity_type, entity_id, previous_values, new_values
  ) VALUES (
    p_admin_id,
    'ASSIGNMENT_REVOKED',
    'assignment',
    v_existing.id,
    jsonb_build_object(
      'filleul_id', v_existing.filleul_id,
      'parrain_id', v_existing.parrain_id,
      'status', 'ACTIVE'
    ),
    jsonb_build_object(
      'filleul_id', v_existing.filleul_id,
      'parrain_id', v_existing.parrain_id,
      'status', 'REVOKED'
    )
  );

  RETURN jsonb_build_object(
    'revoked', true,
    'assignment_id', v_existing.id
  );
END;
$$;

-- 3. Atomic Bulk Assignment of multiple filleuls to one parrain
CREATE OR REPLACE FUNCTION public.admin_bulk_assign_filleuls(
  p_filleul_ids UUID[],
  p_parrain_id  UUID,
  p_admin_id    UUID,
  p_overwrite   BOOLEAN DEFAULT false
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_fid            UUID;
  v_existing       public.assignments%ROWTYPE;
  v_had_existing   BOOLEAN;
  v_parrain_role   TEXT;
  v_new_id         UUID;
  v_assigned_count INTEGER := 0;
  v_skipped_count  INTEGER := 0;
BEGIN
  IF COALESCE(auth.role(), current_user) <> 'service_role' AND NOT public.can_admin_write() THEN
    RAISE EXCEPTION 'Accès refusé : droits administrateur requis.';
  END IF;

  IF array_length(p_filleul_ids, 1) IS NULL THEN
    RAISE EXCEPTION 'Aucun filleul sélectionné.';
  END IF;

  SELECT role INTO v_parrain_role FROM public.participants WHERE id = p_parrain_id;
  IF v_parrain_role IS NULL OR v_parrain_role <> 'PARRAIN' THEN
    RAISE EXCEPTION 'Parrain introuvable ou rôle invalide (%).', p_parrain_id;
  END IF;

  FOREACH v_fid IN ARRAY p_filleul_ids LOOP
    IF v_fid = p_parrain_id THEN
      RAISE EXCEPTION 'Auto-attribution interdite (%).', v_fid;
    END IF;

    v_had_existing := false;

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

      UPDATE public.assignments
      SET status = 'REASSIGNED', updated_at = now()
      WHERE id = v_existing.id;
    END IF;

    INSERT INTO public.assignments (filleul_id, parrain_id, status, created_by)
    VALUES (v_fid, p_parrain_id, 'ACTIVE', p_admin_id)
    RETURNING id INTO v_new_id;

    INSERT INTO public.audit_logs (
      admin_id, action, entity_type, entity_id, previous_values, new_values
    ) VALUES (
      p_admin_id,
      CASE WHEN v_had_existing THEN 'ASSIGNMENT_BULK_REASSIGNED' ELSE 'ASSIGNMENT_BULK_CREATED' END,
      'assignment',
      v_new_id,
      CASE WHEN v_had_existing THEN
        jsonb_build_object('filleul_id', v_existing.filleul_id, 'parrain_id', v_existing.parrain_id)
      ELSE NULL END,
      jsonb_build_object('filleul_id', v_fid, 'parrain_id', p_parrain_id)
    );

    v_assigned_count := v_assigned_count + 1;
  END LOOP;

  RETURN jsonb_build_object(
    'assigned', v_assigned_count,
    'skipped', v_skipped_count
  );
END;
$$;

-- Restrict execution of privileged SECURITY DEFINER RPCs exclusively to service_role
REVOKE ALL ON FUNCTION public.admin_reassign_filleul(UUID, UUID, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_reassign_filleul(UUID, UUID, UUID) TO service_role;

REVOKE ALL ON FUNCTION public.admin_revoke_assignment(UUID, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_revoke_assignment(UUID, UUID) TO service_role;

REVOKE ALL ON FUNCTION public.admin_bulk_assign_filleuls(UUID[], UUID, UUID, BOOLEAN) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_bulk_assign_filleuls(UUID[], UUID, UUID, BOOLEAN) TO service_role;
