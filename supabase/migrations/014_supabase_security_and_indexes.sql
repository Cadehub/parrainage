-- ==============================================================================
-- Migration 014 : Durcissement sécurité Supabase (REVOKE SECURITY DEFINER)
--                 et index de clés étrangères (Postgres Best Practices)
-- ==============================================================================

-- 1. Verrouiller les fonctions SECURITY DEFINER ajoutées en 013 (service_role uniquement)
REVOKE ALL ON FUNCTION public._sync_campaign_alloc_to_live_assignment(UUID, UUID, UUID, TEXT, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._sync_campaign_alloc_to_live_assignment(UUID, UUID, UUID, TEXT, UUID) TO service_role;

REVOKE ALL ON FUNCTION public.trg_assignments_sync_to_active_campaign() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.trg_assignments_sync_to_active_campaign() TO service_role;

REVOKE ALL ON FUNCTION public.trg_participants_auto_enroll_parrain() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.trg_participants_auto_enroll_parrain() TO service_role;

REVOKE ALL ON FUNCTION public.parrain_save_selection(UUID, UUID[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.parrain_save_selection(UUID, UUID[]) TO service_role;

REVOKE ALL ON FUNCTION public.admin_set_allocation(UUID, UUID, UUID, UUID, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_set_allocation(UUID, UUID, UUID, UUID, TEXT) TO service_role;

REVOKE ALL ON FUNCTION public.admin_apply_distribution(UUID, JSONB, UUID, JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_apply_distribution(UUID, JSONB, UUID, JSONB) TO service_role;

-- 2. Index sur clés étrangères fréquemment jointes (prévention full scan)
CREATE INDEX IF NOT EXISTS idx_assignments_campaign_id ON public.assignments(campaign_id);
CREATE INDEX IF NOT EXISTS idx_campaign_allocations_filleul_id ON public.campaign_allocations(filleul_id);
CREATE INDEX IF NOT EXISTS idx_parrain_prefs_filleul_id ON public.parrain_preferences(filleul_id);
CREATE INDEX IF NOT EXISTS idx_parrain_submissions_campaign_id ON public.parrain_submissions(campaign_id);
CREATE INDEX IF NOT EXISTS idx_sponsor_wa_participant_id ON public.sponsor_whatsapp_access(participant_id);
CREATE INDEX IF NOT EXISTS idx_wa_tokens_campaign_id ON public.whatsapp_access_tokens(campaign_id);
CREATE INDEX IF NOT EXISTS idx_wa_recipients_participant_id ON public.whatsapp_campaign_recipients(participant_id);
CREATE INDEX IF NOT EXISTS idx_wa_campaigns_sel_campaign_id ON public.whatsapp_campaigns(selection_campaign_id);
CREATE INDEX IF NOT EXISTS idx_wa_queue_participant_id ON public.whatsapp_message_queue(participant_id);
CREATE INDEX IF NOT EXISTS idx_wa_queue_recipient_id ON public.whatsapp_message_queue(recipient_id);
