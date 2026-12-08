export type ParticipantRole = 'PARRAIN' | 'FILLEUL';
export type ParticipantLangue = 'FR' | 'EN';
export type ParticipantSexe = 'M' | 'F';
export type AssignmentStatus = 'ACTIVE' | 'REVOKED' | 'REASSIGNED';
export type AdminRole = 'SUPER_ADMIN' | 'ADMIN' | 'EDITOR' | 'VIEWER';
export type ImportJobStatus = 'VALIDATED' | 'PROCESSING' | 'COMPLETED' | 'FAILED' | 'PARTIAL';

export interface Participant {
  id: string;
  external_ref: string | null;
  full_name: string;
  normalized_name: string;
  phone: string;
  normalized_phone: string;
  role: ParticipantRole;
  filiere: string;
  niveau: string;
  langue: ParticipantLangue;
  sexe: ParticipantSexe | null;
  formation: string | null;
  salle: string | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

export interface Assignment {
  id: string;
  filleul_id: string;
  parrain_id: string;
  status: AssignmentStatus;
  assigned_at: string;
  updated_at: string;
  created_by: string | null;
}

export interface AssignmentWithParticipants extends Assignment {
  filleul: Participant;
  parrain: Participant;
}

export interface AdminProfile {
  id: string;
  user_id: string;
  full_name: string;
  email: string;
  role: AdminRole;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface AuditLog {
  id: string;
  admin_id: string | null;
  action: string;
  entity_type: string;
  entity_id: string | null;
  previous_values: Record<string, unknown> | null;
  new_values: Record<string, unknown> | null;
  metadata: Record<string, unknown> | null;
  created_at: string;
  admin?: Pick<AdminProfile, 'id' | 'full_name' | 'email' | 'role'> | null;
}

export interface ImportJob {
  id: string;
  admin_id: string | null;
  file_name: string;
  status: ImportJobStatus;
  total_rows: number;
  imported_rows: number;
  skipped_rows: number;
  rejected_rows: number;
  column_mapping: Record<string, string | null> | null;
  error_report: ImportRowIssue[] | null;
  created_at: string;
}

export interface ImportRowIssue {
  rowNumber: number;
  severity: 'error' | 'warning';
  field?: string;
  code: string;
  message: string;
  raw?: Record<string, string>;
}

export interface PlatformSettings {
  id: number;
  platform_name_fr: string;
  platform_name_en: string;
  academic_year: string;
  institution_header_fr: string;
  institution_header_en: string;
  department_header_fr: string;
  department_header_en: string;
  attestation_subtitle_fr: string;
  attestation_subtitle_en: string;
  attestation_city: string;
  signature_left_title_fr: string;
  signature_left_title_en: string;
  signature_right_title_fr: string;
  signature_right_title_en: string;
  seal_label: string;
  contact_email: string | null;
  contact_phone: string | null;
  contact_location: string | null;
  intro_text_fr: string | null;
  intro_text_en: string | null;
  default_language: ParticipantLangue;
  logo_iut_url: string;
  logo_gi_url: string;
  updated_at: string;
  updated_by: string | null;
}

export interface PublicFilleulProfile {
  full_name: string;
  filiere: string;
  niveau: string;
  langue: ParticipantLangue;
  formation: string | null;
  salle: string | null;
  verified_by_phone: boolean;
  has_assignment: boolean;
  parrain: {
    full_name: string;
    filiere: string;
    niveau: string;
    langue: ParticipantLangue;
    phone: string;
    sexe: ParticipantSexe | null;
    formation: string | null;
  } | null;
  assigned_at: string | null;
}

export interface PublicParrainProfile {
  full_name: string;
  filiere: string;
  niveau: string;
  langue: ParticipantLangue;
  sexe: ParticipantSexe | null;
  formation: string | null;
  verified_by_phone: boolean;
  filleuls_count: number;
  filleuls: Array<{
    full_name: string;
    filiere: string;
    niveau: string;
    langue: ParticipantLangue;
    phone: string;
    formation: string | null;
    salle: string | null;
    assigned_at: string;
  }>;
}

export interface PublicSearchCandidate {
  token: string;
  full_name: string;
  filiere: string;
  niveau: string;
  langue: ParticipantLangue;
  masked_phone: string;
}

export interface PublicStats {
  configured: boolean;
  has_data: boolean;
  total_parrains: number;
  total_filleuls: number;
  total_assignments: number;
}
