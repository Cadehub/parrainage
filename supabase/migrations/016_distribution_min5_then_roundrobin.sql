-- ============================================================================
-- 016 : Nouvel algorithme de répartition :
--       1. Prioriser 5 filleuls minimum par parrain (complète aussi ceux < 5
--          issus du formulaire) en prenant uniquement des filleuls de la même
--          filière (GI -> GI, GRT -> GRT).
--       2. Distribuer tout reste +1 au fur et à mesure à chaque parrain de la
--          filière jusqu'à épuisement complet des filleuls.
--       3. Un filleul d'une autre filière ne peut être avec un parrain d'une
--          autre filière QUE s'il a été choisi via le formulaire (PARRAIN_CHOICE).
--       4. Synchroniser les consentements WhatsApp manquants des participants
--          disposant d'un numéro E.164 valide.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.campaign_auto_distribute_remaining(
  p_campaign uuid,
  p_admin uuid DEFAULT NULL::uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_c         public.selection_campaigns%ROWTYPE;
  v_fam       TEXT;
  v_p_id      UUID;
  v_p_cnt     INTEGER;
  v_f_id      UUID;
  v_placed    INTEGER := 0;
  v_gi_cnt    INTEGER := 0;
  v_grt_cnt   INTEGER := 0;
  v_reason    TEXT;
  v_hist_act  TEXT;
  v_phase     INTEGER;
BEGIN
  SELECT * INTO v_c FROM public.selection_campaigns WHERE id = p_campaign FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Campagne introuvable.';
  END IF;

  FOREACH v_fam IN ARRAY ARRAY['GI', 'GRT'] LOOP
    LOOP
      -- Sélectionner un filleul disponible de cette famille (GI ou GRT uniquement) de façon aléatoire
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
      ORDER BY random()
      LIMIT 1;

      EXIT WHEN v_f_id IS NULL;

      -- Choisir le parrain actif de CETTE famille ayant le moins de filleuls :
      -- comme on prend MIN(count) un par un, tous les parrains < 5 (0 -> 1 -> ... -> 5)
      -- atteignent 5 en priorité absolue avant qu'aucun parrain à >= 5 ne reçoive +1.
      SELECT ep.id, count(a.id)::int INTO v_p_id, v_p_cnt
      FROM public.eligible_parrains ep
      LEFT JOIN public.campaign_allocations a
        ON a.eligible_parrain_id = ep.id
       AND a.campaign_id = p_campaign
       AND a.status IN ('RESERVED', 'VALIDATED')
      WHERE ep.campaign_id = p_campaign
        AND ep.status = 'ACTIVE'
        AND ep.family = v_fam
      GROUP BY ep.id
      ORDER BY count(a.id) ASC, random()
      LIMIT 1;

      EXIT WHEN v_p_id IS NULL;

      IF v_p_cnt < 5 THEN
        v_phase := 1;
        v_reason := 'Complément automatique prioritaire jusqu''à 5 filleuls (' || v_fam || ')';
        v_hist_act := 'AUTO_ALLOCATED';
      ELSE
        v_phase := 2;
        v_reason := 'Attribution automatique du surplus (+1 équilibré ' || v_fam || ')';
        v_hist_act := 'AUTO_ALLOCATED';
      END IF;

      INSERT INTO public.campaign_allocations (
        campaign_id, filleul_id, eligible_parrain_id, source, status, created_by, reason
      ) VALUES (
        p_campaign, v_f_id, v_p_id, 'AUTO_PROPOSAL', 'RESERVED', p_admin, v_reason
      );

      PERFORM public._sync_campaign_alloc_to_live_assignment(
        p_campaign, v_f_id, v_p_id, v_reason, p_admin
      );
      PERFORM public._campaign_hist(
        p_campaign, v_f_id, NULL, v_p_id, v_hist_act, v_reason, p_admin
      );
      PERFORM public.log_parrain_activity(
        p_campaign, v_p_id, v_f_id, p_admin, v_fam,
        'AUTO_DISTRIBUTED', jsonb_build_object('phase', v_phase, 'previous_count', v_p_cnt)
      );

      v_placed := v_placed + 1;
      IF v_fam = 'GI' THEN
        v_gi_cnt := v_gi_cnt + 1;
      ELSE
        v_grt_cnt := v_grt_cnt + 1;
      END IF;
    END LOOP;
  END LOOP;

  PERFORM public._campaign_audit(
    p_admin, 'CAMPAIGN_AUTO_DISTRIBUTED', 'campaign', p_campaign,
    jsonb_build_object('placed_total', v_placed, 'gi', v_gi_cnt, 'grt', v_grt_cnt), NULL
  );

  RETURN jsonb_build_object('placed_total', v_placed, 'gi', v_gi_cnt, 'grt', v_grt_cnt);
END;
$function$;

REVOKE ALL ON FUNCTION public.campaign_auto_distribute_remaining(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.campaign_auto_distribute_remaining(uuid, uuid) TO service_role;

-- Compléter les consentements WhatsApp manquants pour les participants avec numéro E.164 valide
-- (sans jamais toucher les lignes déjà REVOKED)
INSERT INTO public.whatsapp_consents (
  participant_id, phone_e164, status, category, consent_source, consented_at, policy_version
)
SELECT
  p.id,
  p.normalized_phone,
  CASE WHEN p.normalized_phone IS NOT NULL THEN 'GRANTED' ELSE 'MISSING' END,
  'OFFICIAL_SPONSORSHIP',
  COALESCE('OFFICIAL_FILE:' || NULLIF(p.source_file, ''), 'ADMIN_OFFICIALLY_ENROLLED'),
  CASE WHEN p.normalized_phone IS NOT NULL THEN now() ELSE NULL END,
  'v1-2026'
FROM public.participants p
WHERE NOT EXISTS (
  SELECT 1 FROM public.whatsapp_consents wc WHERE wc.participant_id = p.id
);

UPDATE public.whatsapp_consents wc
SET phone_e164 = p.normalized_phone,
    status = 'GRANTED',
    consented_at = COALESCE(wc.consented_at, now()),
    updated_at = now()
FROM public.participants p
WHERE p.id = wc.participant_id
  AND wc.status IN ('MISSING', 'UNVERIFIED')
  AND p.normalized_phone IS NOT NULL
  AND p.normalized_phone ~ '^\+[1-9][0-9]{7,14}$';
