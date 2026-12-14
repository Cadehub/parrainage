export type ParticipantRole = 'PARRAIN' | 'FILLEUL';
export type ParticipantLangue = 'FR' | 'EN';
export type ParticipantSexe = 'M' | 'F';
export type AssignmentStatus = 'ACTIVE' | 'REVOKED' | 'REASSIGNED';
export type AssignmentMatchingStatus = 'MATCHED' | 'UNMATCHED_PHONE' | 'AMBIGUOUS_PHONE' | 'MANUAL';
export type AssignmentHistoryAction =
  | 'INITIAL_IMPORT'
  | 'CREATED'
  | 'REASSIGNED'
  | 'REVOKED'
  | 'BULK_CREATED'
  | 'BULK_REASSIGNED'
  | 'CHOICE_RETAINED'
  | 'CONFLICT_RESOLVED'
  | 'AUTO_ALLOCATED'
  | 'ADMIN_ALLOCATED'
  | 'ADMIN_UNALLOCATED'
  | 'CAMPAIGN_FINAL';
export type AdminRole = 'SUPER_ADMIN' | 'ADMIN' | 'EDITOR' | 'VIEWER';
export type ImportJobStatus = 'VALIDATED' | 'PROCESSING' | 'COMPLETED' | 'FAILED' | 'PARTIAL';

export type FiliereFamily = 'GI' | 'GRT';
export type CampaignStatus =
  | 'PREPARATION'
  | 'OPEN'
  | 'CLOSED'
  | 'RESOLUTION'
  | 'VALIDATION'
  | 'FINALIZED';
export type EligibleParrainStatus = 'ACTIVE' | 'REMOVED';
export type ParrainPreferenceStatus = 'ACTIVE' | 'RETAINED' | 'NOT_RETAINED' | 'WITHDRAWN';
export type CampaignAllocationSource =
  | 'PARRAIN_CHOICE'
  | 'CONFLICT_RESOLUTION'
  | 'AUTO_PROPOSAL'
  | 'ADMIN_MANUAL';

export interface SelectionCampaign {
  id: string;
  name: string;
  academic_year: string | null;
  status: CampaignStatus;
  max_filleuls_per_parrain: number;
  grt_max_filleuls_per_parrain?: number;
  form_token?: string | null;
  form_link_active?: boolean;
  form_link_created_at?: string | null;
  opened_at: string | null;
  closed_at: string | null;
  finalized_at: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface EligibleParrain {
  id: string;
  campaign_id: string;
  participant_id: string;
  family: FiliereFamily;
  status: EligibleParrainStatus;
  access_code_version: number;
  access_code_generated_at: string | null;
  access_code_revoked_at: string | null;
  last_login_at: string | null;
  can_complete: boolean;
  added_by: string | null;
  created_at: string;
  removed_at: string | null;
}

export interface CampaignFamilyOverview {
  parrains_total: number;
  filleuls_total: number;
  effective_filleuls?: number;
  parrains_submitted: number;
  parrains_not_participated: number;
  filleuls_selected: number;
  filleuls_unallocated: number;
  conflicts: number;
  parrains_zero: number;
  parrains_full: number;
  parrains_under_five?: number;
  deficit_for_5?: number;
  allocations_to_validate: number;
  max_per_parrain?: number | null;
  min_parrains_needed: number;
  feasible: boolean;
}

export interface CampaignOverview {
  GI: CampaignFamilyOverview;
  GRT: CampaignFamilyOverview;
}

export interface ValidationFamilyReport {
  parrains: number;
  filleuls: number;
  allocated: number;
  parrains_zero: number;
  parrains_over_cap: number;
  unallocated: number;
  feasible: boolean;
  errors: string[];
}

export interface CampaignValidationReport {
  ready: boolean;
  errors: string[];
  families: {
    GI: ValidationFamilyReport;
    GRT: ValidationFamilyReport;
  };
}

export interface Participant {
  id: string;
  external_ref: string | null;
  full_name: string | null;
  normalized_name: string | null;
  phone: string | null;
  phone_raw?: string | null;
  normalized_phone: string | null;
  secondary_normalized_phones?: string[];
  role: ParticipantRole;
  filiere: string | null;
  niveau: string | null;
  langue: ParticipantLangue | null;
  sexe: ParticipantSexe | null;
  formation: string | null;
  salle: string | null;
  notes: string | null;
  is_ambiguous?: boolean;
  ambiguity_note?: string | null;
  source_file?: string | null;
  created_at: string;
  updated_at: string;
}

export interface Assignment {
  id: string;
  filleul_id: string;
  parrain_id: string | null;
  parrain_phone_raw: string | null;
  parrain_phone_normalized: string | null;
  matching_status: AssignmentMatchingStatus;
  matching_notes: string | null;
  status: AssignmentStatus;
  assigned_at: string;
  ended_at: string | null;
  updated_at: string;
  created_by: string | null;
  ended_by: string | null;
  change_reason: string | null;
}

export interface AssignmentWithParticipants extends Assignment {
  filleul: Participant;
  parrain: Participant | null;
}

export interface AssignmentHistoryEntry {
  id: string;
  filleul_id: string;
  previous_assignment_id: string | null;
  new_assignment_id: string | null;
  previous_parrain_id: string | null;
  previous_parrain_name: string | null;
  previous_parrain_phone: string | null;
  new_parrain_id: string | null;
  new_parrain_name: string | null;
  new_parrain_phone: string | null;
  action: AssignmentHistoryAction;
  reason: string | null;
  admin_id: string | null;
  changed_at: string;
  filleul?: Pick<Participant, 'id' | 'full_name' | 'filiere' | 'niveau' | 'phone' | 'phone_raw'> | null;
  admin?: Pick<AdminProfile, 'id' | 'full_name' | 'email' | 'role'> | null;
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
  full_name: string | null;
  filiere: string | null;
  niveau: string | null;
  langue: ParticipantLangue | null;
  formation: string | null;
  salle: string | null;
  verified_by_phone: boolean;
  has_assignment: boolean;
  publication_pending?: boolean;
  parrain: {
    full_name: string | null;
    filiere: string | null;
    niveau: string | null;
    langue: ParticipantLangue | null;
    phone: string | null;
    phone_raw?: string | null;
    sexe: ParticipantSexe | null;
    formation: string | null;
    matching_status?: AssignmentMatchingStatus;
  } | null;
  assigned_at: string | null;
}

export interface PublicParrainProfile {
  full_name: string | null;
  phone?: string | null;
  filiere: string | null;
  niveau: string | null;
  langue: ParticipantLangue | null;
  sexe: ParticipantSexe | null;
  formation: string | null;
  verified_by_phone: boolean;
  publication_pending?: boolean;
  filleuls_count: number;
  filleuls: Array<{
    full_name: string | null;
    filiere: string | null;
    niveau: string | null;
    langue: ParticipantLangue | null;
    phone: string | null;
    formation: string | null;
    salle: string | null;
    assigned_at: string;
  }>;
}

export interface PublicSearchCandidate {
  token: string;
  full_name: string;
  filiere: string | null;
  niveau: string | null;
  langue: ParticipantLangue | null;
  masked_phone: string;
}

export interface PublicStats {
  configured: boolean;
  has_data: boolean;
  total_parrains: number;
  total_filleuls: number;
  total_assignments: number;
}
