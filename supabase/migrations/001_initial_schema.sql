-- ============================================================================
-- Migration 001: Initial Schema — Plateforme Officielle de Gestion des Parrainages
-- Université de Douala • Institut Universitaire de Technologie (IUT)
-- Département de Génie Informatique (Club GI)
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE EXTENSION IF NOT EXISTS unaccent;

-- ----------------------------------------------------------------------------
-- Helper: updated_at trigger
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

-- ----------------------------------------------------------------------------
-- 1. admin_profiles
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.admin_profiles (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     UUID NOT NULL UNIQUE REFERENCES auth.users(id) ON DELETE CASCADE,
  full_name   TEXT NOT NULL CHECK (char_length(trim(full_name)) >= 2),
  email       TEXT NOT NULL UNIQUE,
  role        TEXT NOT NULL DEFAULT 'ADMIN'
              CHECK (role IN ('SUPER_ADMIN', 'ADMIN', 'EDITOR', 'VIEWER')),
  is_active   BOOLEAN NOT NULL DEFAULT true,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TRIGGER trg_admin_profiles_updated_at
  BEFORE UPDATE ON public.admin_profiles
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 2. participants
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.participants (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  external_ref     TEXT NULL UNIQUE,
  full_name        TEXT NOT NULL CHECK (char_length(trim(full_name)) >= 2),
  normalized_name  TEXT NOT NULL CHECK (char_length(trim(normalized_name)) >= 2),
  phone            TEXT NOT NULL CHECK (char_length(trim(phone)) >= 6),
  normalized_phone TEXT NOT NULL UNIQUE CHECK (char_length(trim(normalized_phone)) >= 8),
  role             TEXT NOT NULL CHECK (role IN ('PARRAIN', 'FILLEUL')),
  filiere          TEXT NOT NULL CHECK (char_length(trim(filiere)) >= 1),
  niveau           TEXT NOT NULL CHECK (char_length(trim(niveau)) >= 1),
  langue           TEXT NOT NULL DEFAULT 'FR' CHECK (langue IN ('FR', 'EN')),
  sexe             TEXT NULL CHECK (sexe IS NULL OR sexe IN ('M', 'F')),
  formation        TEXT NULL,
  salle            TEXT NULL,
  notes            TEXT NULL,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TRIGGER trg_participants_updated_at
  BEFORE UPDATE ON public.participants
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE INDEX IF NOT EXISTS idx_participants_normalized_name_trgm
  ON public.participants USING gin (normalized_name gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_participants_normalized_name_btree
  ON public.participants (normalized_name);
CREATE INDEX IF NOT EXISTS idx_participants_normalized_phone
  ON public.participants (normalized_phone);
CREATE INDEX IF NOT EXISTS idx_participants_role
  ON public.participants (role);
CREATE INDEX IF NOT EXISTS idx_participants_filiere
  ON public.participants (filiere);
CREATE INDEX IF NOT EXISTS idx_participants_niveau
  ON public.participants (niveau);
CREATE INDEX IF NOT EXISTS idx_participants_langue
  ON public.participants (langue);

-- ----------------------------------------------------------------------------
-- 3. assignments
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.assignments (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  filleul_id   UUID NOT NULL REFERENCES public.participants(id) ON DELETE RESTRICT,
  parrain_id   UUID NOT NULL REFERENCES public.participants(id) ON DELETE RESTRICT,
  status       TEXT NOT NULL DEFAULT 'ACTIVE'
               CHECK (status IN ('ACTIVE', 'REVOKED', 'REASSIGNED')),
  assigned_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by   UUID NULL REFERENCES public.admin_profiles(id) ON DELETE SET NULL,
  CONSTRAINT chk_assignments_no_self CHECK (filleul_id <> parrain_id)
);

CREATE TRIGGER trg_assignments_updated_at
  BEFORE UPDATE ON public.assignments
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Strictly ONE active assignment per filleul (parrain may have multiple filleuls)
CREATE UNIQUE INDEX IF NOT EXISTS idx_assignments_one_active_filleul
  ON public.assignments (filleul_id)
  WHERE status = 'ACTIVE';

CREATE INDEX IF NOT EXISTS idx_assignments_parrain_active
  ON public.assignments (parrain_id)
  WHERE status = 'ACTIVE';

CREATE INDEX IF NOT EXISTS idx_assignments_filleul_all
  ON public.assignments (filleul_id, assigned_at DESC);

-- Trigger enforcing participant roles match assignment roles
CREATE OR REPLACE FUNCTION public.validate_assignment_roles()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  v_filleul_role TEXT;
  v_parrain_role TEXT;
BEGIN
  SELECT role INTO v_filleul_role FROM public.participants WHERE id = NEW.filleul_id;
  SELECT role INTO v_parrain_role FROM public.participants WHERE id = NEW.parrain_id;

  IF v_filleul_role IS NULL THEN
    RAISE EXCEPTION 'Filleul introuvable (%).', NEW.filleul_id;
  END IF;

  IF v_parrain_role IS NULL THEN
    RAISE EXCEPTION 'Parrain introuvable (%).', NEW.parrain_id;
  END IF;

  IF v_filleul_role <> 'FILLEUL' THEN
    RAISE EXCEPTION 'Le participant % n''a pas le rôle FILLEUL.', NEW.filleul_id;
  END IF;

  IF v_parrain_role <> 'PARRAIN' THEN
    RAISE EXCEPTION 'Le participant % n''a pas le rôle PARRAIN.', NEW.parrain_id;
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_assignments_validate_roles
  BEFORE INSERT OR UPDATE OF filleul_id, parrain_id ON public.assignments
  FOR EACH ROW EXECUTE FUNCTION public.validate_assignment_roles();

-- ----------------------------------------------------------------------------
-- 4. audit_logs
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.audit_logs (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  admin_id        UUID NULL REFERENCES public.admin_profiles(id) ON DELETE SET NULL,
  action          TEXT NOT NULL,
  entity_type     TEXT NOT NULL,
  entity_id       UUID NULL,
  previous_values JSONB NULL,
  new_values      JSONB NULL,
  metadata        JSONB NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_created_at
  ON public.audit_logs (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_entity
  ON public.audit_logs (entity_type, entity_id);
CREATE INDEX IF NOT EXISTS idx_audit_logs_admin
  ON public.audit_logs (admin_id);

-- ----------------------------------------------------------------------------
-- 5. import_jobs
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.import_jobs (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  admin_id        UUID NULL REFERENCES public.admin_profiles(id) ON DELETE SET NULL,
  file_name       TEXT NOT NULL,
  status          TEXT NOT NULL
                  CHECK (status IN ('VALIDATED', 'PROCESSING', 'COMPLETED', 'FAILED', 'PARTIAL')),
  total_rows      INTEGER NOT NULL DEFAULT 0 CHECK (total_rows >= 0),
  imported_rows   INTEGER NOT NULL DEFAULT 0 CHECK (imported_rows >= 0),
  skipped_rows    INTEGER NOT NULL DEFAULT 0 CHECK (skipped_rows >= 0),
  rejected_rows   INTEGER NOT NULL DEFAULT 0 CHECK (rejected_rows >= 0),
  column_mapping  JSONB NULL,
  error_report    JSONB NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_import_jobs_created_at
  ON public.import_jobs (created_at DESC);

-- ----------------------------------------------------------------------------
-- 6. platform_settings (singleton id = 1)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.platform_settings (
  id                      INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  platform_name_fr        TEXT NOT NULL DEFAULT 'Plateforme de Parrainage — IUT Douala • Génie Informatique',
  platform_name_en        TEXT NOT NULL DEFAULT 'Mentorship Platform — IUT Douala • Computer Engineering',
  academic_year           TEXT NOT NULL DEFAULT '2026',
  institution_header_fr   TEXT NOT NULL DEFAULT 'UNIVERSITÉ DE DOUALA • INSTITUT UNIVERSITAIRE DE TECHNOLOGIE',
  institution_header_en   TEXT NOT NULL DEFAULT 'UNIVERSITY OF DOUALA • UNIVERSITY INSTITUTE OF TECHNOLOGY',
  department_header_fr    TEXT NOT NULL DEFAULT 'DÉPARTEMENT DE GÉNIE INFORMATIQUE — CLUB GI',
  department_header_en    TEXT NOT NULL DEFAULT 'DEPARTMENT OF COMPUTER ENGINEERING — CLUB GI',
  attestation_subtitle_fr TEXT NOT NULL DEFAULT 'Année Académique 2026 — Cohésion, Excellence & Partage',
  attestation_subtitle_en TEXT NOT NULL DEFAULT 'Academic Year 2026 — Cohesion, Excellence & Sharing',
  attestation_city        TEXT NOT NULL DEFAULT 'Douala',
  signature_left_title_fr TEXT NOT NULL DEFAULT 'Le Président du Club GI',
  signature_left_title_en TEXT NOT NULL DEFAULT 'President of Club GI',
  signature_right_title_fr TEXT NOT NULL DEFAULT 'Visa du Chef de Département',
  signature_right_title_en TEXT NOT NULL DEFAULT 'Head of Department Endorsement',
  seal_label              TEXT NOT NULL DEFAULT 'CLUB GI',
  contact_email           TEXT NULL,
  contact_phone           TEXT NULL,
  contact_location        TEXT NULL DEFAULT 'Campus IUT, Université de Douala, Cameroun',
  intro_text_fr           TEXT NULL DEFAULT 'Parce que chaque parcours mérite d''être accompagné, retrouvez votre parrain ou vos filleuls en quelques instants.',
  intro_text_en           TEXT NULL DEFAULT 'Because every academic journey deserves guidance, find your academic mentor or mentees in moments.',
  default_language        TEXT NOT NULL DEFAULT 'FR' CHECK (default_language IN ('FR', 'EN')),
  logo_iut_url            TEXT NOT NULL DEFAULT '/images/logo_iut.png',
  logo_gi_url             TEXT NOT NULL DEFAULT '/images/logo_gi.png',
  updated_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by              UUID NULL REFERENCES public.admin_profiles(id) ON DELETE SET NULL
);

CREATE TRIGGER trg_platform_settings_updated_at
  BEFORE UPDATE ON public.platform_settings
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

INSERT INTO public.platform_settings (id)
VALUES (1)
ON CONFLICT (id) DO NOTHING;
