-- ============================================================================
-- 015 : Dédoublonnage complet, purge des attributions hors-formulaire,
--       suppression du plafond et du blocage inter-filières dans le formulaire,
--       modification après validation, réouverture sûre et attribution aléatoire
--       à la validation finale.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Assouplissement préalable des contraintes & triggers (avant fusion ARCEL WILSON)
-- ----------------------------------------------------------------------------
ALTER TABLE public.parrain_preferences
  DROP CONSTRAINT IF EXISTS parrain_preferences_rank_check;
ALTER TABLE public.parrain_preferences
  ADD CONSTRAINT parrain_preferences_rank_check CHECK (rank >= 1);

ALTER TABLE public.selection_campaigns
  DROP CONSTRAINT IF EXISTS selection_campaigns_max_filleuls_per_parrain_check;
ALTER TABLE public.selection_campaigns
  DROP CONSTRAINT IF EXISTS selection_campaigns_grt_max_filleuls_per_parrain_check;

CREATE OR REPLACE FUNCTION public.trg_validate_parrain_preference()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $function$
DECLARE
  v_el public.eligible_parrains%ROWTYPE;
  v_c public.selection_campaigns%ROWTYPE;
  v_f public.participants%ROWTYPE;
BEGIN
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
  IF NEW.status IN ('ACTIVE', 'RETAINED') AND v_el.status <> 'ACTIVE' THEN
    RAISE EXCEPTION 'Ce parrain n''est plus autorisé dans la campagne.';
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.trg_validate_campaign_allocation()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $function$
DECLARE
  v_el public.eligible_parrains%ROWTYPE;
  v_c public.selection_campaigns%ROWTYPE;
  v_f public.participants%ROWTYPE;
  v_pp public.participants%ROWTYPE;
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
  IF v_c.status = 'FINALIZED' AND NEW.status = 'RESERVED' THEN
    RAISE EXCEPTION 'La campagne est finalisée : toute modification passe par une réouverture ou réattribution.';
  END IF;
  SELECT * INTO v_f FROM public.participants WHERE id = NEW.filleul_id;
  IF NOT FOUND OR v_f.role <> 'FILLEUL' THEN
    RAISE EXCEPTION 'Le participant attribué n''est pas un filleul.';
  END IF;
  SELECT * INTO v_pp FROM public.participants WHERE id = v_el.participant_id;
  IF v_pp.id = v_f.id THEN
    RAISE EXCEPTION 'Auto-attribution interdite.';
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.trg_enforce_assignment_rules()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $function$
BEGIN
  IF NEW.status <> 'ACTIVE' OR NEW.parrain_id IS NULL THEN
    RETURN NEW;
  END IF;
  IF NEW.filleul_id = NEW.parrain_id THEN
    RAISE EXCEPTION 'Auto-attribution interdite.';
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public._sync_campaign_alloc_to_live_assignment(
  p_campaign uuid,
  p_filleul uuid,
  p_eligible uuid,
  p_reason text,
  p_admin uuid DEFAULT NULL::uuid
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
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
$function$;

CREATE OR REPLACE FUNCTION public.trg_assignments_sync_to_active_campaign()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_camp_id UUID;
  v_el_id   UUID;
  v_p_fam   TEXT;
BEGIN
  IF current_setting('app.skip_assignment_sync', true) = '1' THEN
    RETURN NEW;
  END IF;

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
    SELECT COALESCE(family, 'GI') INTO v_p_fam FROM public.participants WHERE id = NEW.parrain_id;
    IF v_p_fam NOT IN ('GI', 'GRT') THEN
      v_p_fam := 'GI';
    END IF;

    INSERT INTO public.eligible_parrains (campaign_id, participant_id, family, status)
    VALUES (v_camp_id, NEW.parrain_id, v_p_fam, 'ACTIVE')
    ON CONFLICT (campaign_id, participant_id) DO NOTHING;

    SELECT id INTO v_el_id
    FROM public.eligible_parrains
    WHERE campaign_id = v_camp_id AND participant_id = NEW.parrain_id;

    IF v_el_id IS NOT NULL THEN
      IF EXISTS (
        SELECT 1 FROM public.campaign_allocations
        WHERE campaign_id = v_camp_id
          AND filleul_id = NEW.filleul_id
          AND eligible_parrain_id = v_el_id
          AND status IN ('RESERVED', 'VALIDATED')
      ) THEN
        RETURN NEW;
      END IF;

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

  RETURN NEW;
END;
$function$;

-- ----------------------------------------------------------------------------
-- 2. Purge des attributions hors-formulaire (on ne garde QUE PARRAIN_CHOICE)
-- ----------------------------------------------------------------------------
-- Désactiver temporairement le trigger assignments -> campaign pendant la purge
ALTER TABLE public.assignments DISABLE TRIGGER trg_assignments_after_sync_campaign;

-- Supprimer toutes les allocations hors PARRAIN_CHOICE ou déjà libérées
DELETE FROM public.campaign_allocations
WHERE source <> 'PARRAIN_CHOICE'
   OR status = 'RELEASED';

-- Remettre les choix formulaire en RESERVED tant que la campagne active n'est pas finalisée
UPDATE public.campaign_allocations
SET status = 'RESERVED', updated_at = now()
WHERE source = 'PARRAIN_CHOICE' AND status <> 'RESERVED';

-- Supprimer l'historique d'attribution puis les attributions hors-formulaire
DELETE FROM public.assignment_history;

DELETE FROM public.assignments a
WHERE a.status <> 'ACTIVE'
   OR NOT EXISTS (
     SELECT 1
     FROM public.campaign_allocations ca
     JOIN public.eligible_parrains ep ON ep.id = ca.eligible_parrain_id
     WHERE ca.source = 'PARRAIN_CHOICE'
       AND ca.status IN ('RESERVED', 'VALIDATED')
       AND ca.filleul_id = a.filleul_id
       AND ep.participant_id = a.parrain_id
   );

-- Nettoyer l'ancienne campagne test finalisée s'il en existe une sans PARRAIN_CHOICE
DELETE FROM public.activity_logs al
WHERE al.campaign_id IN (
  SELECT sc.id FROM public.selection_campaigns sc
  WHERE sc.status = 'FINALIZED'
    AND NOT EXISTS (SELECT 1 FROM public.campaign_allocations ca WHERE ca.campaign_id = sc.id)
);
DELETE FROM public.parrain_preferences pp
WHERE pp.campaign_id IN (
  SELECT sc.id FROM public.selection_campaigns sc
  WHERE sc.status = 'FINALIZED'
    AND NOT EXISTS (SELECT 1 FROM public.campaign_allocations ca WHERE ca.campaign_id = sc.id)
);
DELETE FROM public.parrain_submissions ps
WHERE ps.campaign_id IN (
  SELECT sc.id FROM public.selection_campaigns sc
  WHERE sc.status = 'FINALIZED'
    AND NOT EXISTS (SELECT 1 FROM public.campaign_allocations ca WHERE ca.campaign_id = sc.id)
);
DELETE FROM public.eligible_parrains ep
WHERE ep.campaign_id IN (
  SELECT sc.id FROM public.selection_campaigns sc
  WHERE sc.status = 'FINALIZED'
    AND NOT EXISTS (SELECT 1 FROM public.campaign_allocations ca WHERE ca.campaign_id = sc.id)
);
DELETE FROM public.selection_campaigns sc
WHERE sc.status = 'FINALIZED'
  AND NOT EXISTS (SELECT 1 FROM public.campaign_allocations ca WHERE ca.campaign_id = sc.id);

-- Nettoyer les préférences sans allocation PARRAIN_CHOICE
DELETE FROM public.parrain_preferences pr
WHERE NOT EXISTS (
  SELECT 1 FROM public.campaign_allocations ca
  WHERE ca.campaign_id = pr.campaign_id
    AND ca.eligible_parrain_id = pr.eligible_parrain_id
    AND ca.filleul_id = pr.filleul_id
    AND ca.source = 'PARRAIN_CHOICE'
);

ALTER TABLE public.assignments ENABLE TRIGGER trg_assignments_after_sync_campaign;

-- ----------------------------------------------------------------------------
-- 3. Dédoublonnage complet des participants (noms, noms inversés, et téléphones)
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  v_dup_id     UUID;
  v_keeper_id  UUID;
  v_dup_el_id  UUID;
  v_keep_el_id UUID;
  v_rec        RECORD;
  v_pair       RECORD;
  v_camp_id    UUID;
BEGIN
  -- Normaliser d'abord normalized_name (minuscules, sans accents, espaces simples)
  UPDATE public.participants
  SET normalized_name = NULLIF(
    trim(regexp_replace(lower(translate(full_name, 'ÀÂÄÉÈÊËÎÏÔÖÙÛÜÇàâäéèêëîïôöùûüç', 'aaaeeeeiioouuucaaaeeeeiioouuuc')), '\s+', ' ', 'g')),
    ''
  )
  WHERE full_name IS NOT NULL;

  -- Table temporaire des paires (duplicate_id -> keeper_id) à fusionner
  CREATE TEMP TABLE _dedup_map (
    dup_id UUID PRIMARY KEY,
    keeper_id UUID NOT NULL
  ) ON COMMIT DROP;

  -- A. Paires exactes connues & variantes d'ordre de mots / nom complet vs raccourci
  -- 1) ARCEL WILSON (32eadfb0) -> TUODJOU ARCEL WILSON (ea84c749) [les deux ont 5 PARRAIN_CHOICE]
  -- 2) NGOUNGOURE MFOSSI MOUNA ANITA ROUCHDA (ed496e01) -> Ngoungoure mfossi Mouna (f5277c32, PARRAIN_CHOICE)
  -- 3) Sean Eliott Doualla Ebele (f0ae0c83) -> SEAN ELIOTT DOUALLA EBELE (388f6eb8, PARRAIN_CHOICE)
  -- 4) DOUALLA MBOU ARIEL NOE (82132ff9) -> DOUALLA MBOU ARIEL NOE (55599421)
  -- 5) WENDJEL WENDJEL RICHARD ANTHONY (361e2dac) -> Wendjel Wendjel Richard Anthony (51d367d7, tel récent +237673297550)
  -- 6) NDONGOUNG NDONGOUNG FRED (02500958) -> FRED NDONGOUNG NDONGOUNG (6ede825d)
  -- 7) Sony Nintidem (613f008f) -> NINTIDEM SONY (64d83375)
  -- 8) Titchoua Lauraine Camille (67f9d981) -> Titchoua Tchatchouang Lauraine Camille (93cbbb15, PARRAIN_CHOICE)

  -- Insérer dynamiquement tout doublon détecté par (sorted_tokens) OU (normalized_name) OU (normalized_phone)
  -- Priorité du keeper :
  --   1) a un choix formulaire PARRAIN_CHOICE (filleul ou parrain)
  --   2) source_file IS NULL (ajout/modification manuelle récente)
  --   3) longueur du full_name décroissante
  --   4) created_at ASC, id ASC
  FOR v_rec IN
    WITH ranked AS (
      SELECT
        p.id,
        trim(regexp_replace(lower(translate(COALESCE(p.full_name, ''), 'ÀÂÄÉÈÊËÎÏÔÖÙÛÜÇàâäéèêëîïôöùûüç', 'aaaeeeeiioouuucaaaeeeeiioouuuc')), '\s+', ' ', 'g')) AS nname,
        array_to_string(
          ARRAY(
            SELECT unnest(regexp_split_to_array(trim(regexp_replace(lower(translate(COALESCE(p.full_name, ''), 'ÀÂÄÉÈÊËÎÏÔÖÙÛÜÇàâäéèêëîïôöùûüç', 'aaaeeeeiioouuucaaaeeeeiioouuuc')), '\s+', ' ', 'g')), '\s+')) AS tok
            ORDER BY tok
          ), ' '
        ) AS sorted_tokens,
        (
          EXISTS (
            SELECT 1 FROM public.campaign_allocations ca
            LEFT JOIN public.eligible_parrains ep ON ep.id = ca.eligible_parrain_id
            WHERE ca.source = 'PARRAIN_CHOICE' AND ca.status IN ('RESERVED','VALIDATED')
              AND (ca.filleul_id = p.id OR ep.participant_id = p.id)
          )
        ) AS has_choice,
        (p.source_file IS NULL) AS is_manual,
        coalesce(char_length(p.full_name), 0) AS name_len,
        p.created_at
      FROM public.participants p
    ),
    dup_tok AS (
      SELECT
        id,
        first_value(id) OVER (
          PARTITION BY sorted_tokens
          ORDER BY has_choice DESC, is_manual DESC, name_len DESC, created_at ASC, id ASC
        ) AS keeper_id
      FROM ranked
      WHERE sorted_tokens <> ''
    )
    SELECT id AS dup_id, keeper_id
    FROM dup_tok
    WHERE id <> keeper_id
  LOOP
    INSERT INTO _dedup_map(dup_id, keeper_id) VALUES (v_rec.dup_id, v_rec.keeper_id)
    ON CONFLICT (dup_id) DO NOTHING;
  END LOOP;

  -- Maintenant détecter les doublons restants par normalized_phone (parmi ceux non déjà marqués dup_id)
  FOR v_rec IN
    WITH remaining AS (
      SELECT
        p.id,
        p.normalized_phone,
        (
          EXISTS (
            SELECT 1 FROM public.campaign_allocations ca
            LEFT JOIN public.eligible_parrains ep ON ep.id = ca.eligible_parrain_id
            WHERE ca.source = 'PARRAIN_CHOICE' AND ca.status IN ('RESERVED','VALIDATED')
              AND (ca.filleul_id = p.id OR ep.participant_id = p.id)
          )
        ) AS has_choice,
        (p.source_file IS NULL) AS is_manual,
        coalesce(char_length(p.full_name), 0) AS name_len,
        p.created_at
      FROM public.participants p
      WHERE p.normalized_phone IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM _dedup_map dm WHERE dm.dup_id = p.id)
    ),
    dup_ph AS (
      SELECT
        id,
        first_value(id) OVER (
          PARTITION BY normalized_phone
          ORDER BY has_choice DESC, is_manual DESC, name_len DESC, created_at ASC, id ASC
        ) AS keeper_id
      FROM remaining
    )
    SELECT id AS dup_id, keeper_id
    FROM dup_ph
    WHERE id <> keeper_id
  LOOP
    INSERT INTO _dedup_map(dup_id, keeper_id) VALUES (v_rec.dup_id, v_rec.keeper_id)
    ON CONFLICT (dup_id) DO NOTHING;
  END LOOP;

  -- Résoudre d'éventuelles chaînes (A -> B -> C) pour que keeper_id soit toujours un nœud final
  LOOP
    UPDATE _dedup_map m
    SET keeper_id = nxt.keeper_id
    FROM _dedup_map nxt
    WHERE m.keeper_id = nxt.dup_id;
    EXIT WHEN NOT FOUND;
  END LOOP;

  -- Exécuter la fusion pour chaque doublon
  ALTER TABLE public.assignments DISABLE TRIGGER trg_assignments_after_sync_campaign;

  FOR v_pair IN SELECT dup_id, keeper_id FROM _dedup_map LOOP
    v_dup_id := v_pair.dup_id;
    v_keeper_id := v_pair.keeper_id;

    -- Transférer les attributions de filleul s'il y en a
    UPDATE public.assignments
    SET filleul_id = v_keeper_id
    WHERE filleul_id = v_dup_id
      AND NOT EXISTS (
        SELECT 1 FROM public.assignments a2
        WHERE a2.filleul_id = v_keeper_id AND a2.status = 'ACTIVE'
      );
    DELETE FROM public.assignments WHERE filleul_id = v_dup_id;

    -- Transférer les attributions où le doublon est parrain
    UPDATE public.assignments
    SET parrain_id = v_keeper_id
    WHERE parrain_id = v_dup_id;

    -- Transférer les allocations filleul
    UPDATE public.campaign_allocations
    SET filleul_id = v_keeper_id
    WHERE filleul_id = v_dup_id
      AND NOT EXISTS (
        SELECT 1 FROM public.campaign_allocations ca2
        WHERE ca2.campaign_id = campaign_allocations.campaign_id
          AND ca2.filleul_id = v_keeper_id
          AND ca2.status IN ('RESERVED', 'VALIDATED')
      );
    DELETE FROM public.campaign_allocations WHERE filleul_id = v_dup_id;

    -- Transférer les eligible_parrains et leurs choix (parrain) par campagne
    FOR v_camp_id, v_dup_el_id IN
      SELECT campaign_id, id FROM public.eligible_parrains WHERE participant_id = v_dup_id
    LOOP
      SELECT id INTO v_keep_el_id
      FROM public.eligible_parrains
      WHERE campaign_id = v_camp_id AND participant_id = v_keeper_id;

      IF v_keep_el_id IS NULL THEN
        UPDATE public.eligible_parrains
        SET participant_id = v_keeper_id
        WHERE id = v_dup_el_id;
      ELSE
        -- Transférer allocations, préférences, soumissions et logs de v_dup_el_id -> v_keep_el_id
        UPDATE public.campaign_allocations
        SET eligible_parrain_id = v_keep_el_id
        WHERE eligible_parrain_id = v_dup_el_id;

        INSERT INTO public.parrain_preferences (campaign_id, eligible_parrain_id, filleul_id, rank, status, decided_at, decided_by)
        SELECT campaign_id, v_keep_el_id, filleul_id, rank, status, decided_at, decided_by
        FROM public.parrain_preferences
        WHERE eligible_parrain_id = v_dup_el_id
        ON CONFLICT (campaign_id, eligible_parrain_id, filleul_id) DO NOTHING;
        DELETE FROM public.parrain_preferences WHERE eligible_parrain_id = v_dup_el_id;

        IF EXISTS (SELECT 1 FROM public.parrain_submissions WHERE eligible_parrain_id = v_dup_el_id) THEN
          INSERT INTO public.parrain_submissions (eligible_parrain_id, campaign_id, submitted_at, updated_at, submit_count)
          SELECT v_keep_el_id, campaign_id, submitted_at, updated_at, submit_count
          FROM public.parrain_submissions
          WHERE eligible_parrain_id = v_dup_el_id
          ON CONFLICT (eligible_parrain_id) DO UPDATE
          SET updated_at = GREATEST(public.parrain_submissions.updated_at, EXCLUDED.updated_at),
              submit_count = public.parrain_submissions.submit_count + EXCLUDED.submit_count;
          DELETE FROM public.parrain_submissions WHERE eligible_parrain_id = v_dup_el_id;
        END IF;

        UPDATE public.activity_logs
        SET eligible_parrain_id = v_keep_el_id
        WHERE eligible_parrain_id = v_dup_el_id;

        DELETE FROM public.sponsor_whatsapp_access WHERE eligible_parrain_id = v_dup_el_id;
        DELETE FROM public.whatsapp_access_tokens WHERE eligible_parrain_id = v_dup_el_id;
        DELETE FROM public.eligible_parrains WHERE id = v_dup_el_id;
      END IF;
    END LOOP;

    -- Transférer parrain_preferences / activity_logs côté filleul
    DELETE FROM public.parrain_preferences WHERE filleul_id = v_dup_id
      AND EXISTS (
        SELECT 1 FROM public.parrain_preferences p2
        WHERE p2.campaign_id = parrain_preferences.campaign_id
          AND p2.eligible_parrain_id = parrain_preferences.eligible_parrain_id
          AND p2.filleul_id = v_keeper_id
      );
    UPDATE public.parrain_preferences SET filleul_id = v_keeper_id WHERE filleul_id = v_dup_id;
    UPDATE public.activity_logs SET filleul_id = v_keeper_id WHERE filleul_id = v_dup_id;

    -- Nettoyer WhatsApp & historique éventuels
    DELETE FROM public.whatsapp_consents WHERE participant_id = v_dup_id;
    DELETE FROM public.sponsor_whatsapp_access WHERE participant_id = v_dup_id;
    DELETE FROM public.whatsapp_message_queue WHERE participant_id = v_dup_id;
    DELETE FROM public.whatsapp_campaign_recipients WHERE participant_id = v_dup_id;
    DELETE FROM public.assignment_history WHERE filleul_id = v_dup_id;

    -- Supprimer le doublon
    DELETE FROM public.participants WHERE id = v_dup_id;
  END LOOP;

  ALTER TABLE public.assignments ENABLE TRIGGER trg_assignments_after_sync_campaign;

  -- Nettoyer les drapeaux d'ambiguïté hérités des numéros partagés désormais dédoublonnés
  UPDATE public.participants
  SET is_ambiguous = false,
      ambiguity_note = NULL,
      secondary_normalized_phones = '{}'
  WHERE is_ambiguous = true OR cardinality(secondary_normalized_phones) > 0;

  -- Réindexer proprement les rangs de parrain_preferences par parrain
  WITH renum AS (
    SELECT id, row_number() OVER (PARTITION BY eligible_parrain_id ORDER BY rank ASC, created_at ASC) AS new_rank
    FROM public.parrain_preferences
    WHERE status IN ('ACTIVE', 'RETAINED')
  )
  UPDATE public.parrain_preferences pp
  SET rank = r.new_rank
  FROM renum r
  WHERE pp.id = r.id AND pp.rank <> r.new_rank;
END $$;

-- Contraintes d'unicité sur normalized_phone et normalized_name pour empêcher tout nouveau doublon
CREATE UNIQUE INDEX IF NOT EXISTS uq_participants_normalized_phone
  ON public.participants (normalized_phone)
  WHERE normalized_phone IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_participants_normalized_name
  ON public.participants (normalized_name)
  WHERE normalized_name IS NOT NULL;

-- ----------------------------------------------------------------------------
-- 4. Fonctions métier mises à jour :
--    - parrain_save_selection : cross-filière autorisé, sans plafond, modifiable après validation
--    - admin_campaign_transition : réouverture sûre (y compris depuis FINALIZED) sans toucher PARRAIN_CHOICE
--    - campaign_auto_distribute_remaining : tirage aléatoire même filière pour parrains sans choix
--    - admin_finalize_campaign : attribution aléatoire aux parrains à 0 + validation + visibilité publique
--    - campaign_overview & campaign_validation_report : adaptés sans plafond ni erreur cross-filière
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.parrain_save_selection(
  p_eligible uuid,
  p_filleul_ids uuid[]
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_el            public.eligible_parrains%ROWTYPE;
  v_c             public.selection_campaigns%ROWTYPE;
  v_f             public.participants%ROWTYPE;
  v_ids           UUID[];
  v_id            UUID;
  v_removed_id    UUID;
  v_rank          INTEGER := 0;
  v_had_sub       BOOLEAN := false;
BEGIN
  SELECT * INTO v_el FROM public.eligible_parrains WHERE id = p_eligible FOR UPDATE;
  IF NOT FOUND OR v_el.status <> 'ACTIVE' THEN
    RAISE EXCEPTION 'Parrain non autorisé.';
  END IF;

  SELECT * INTO v_c FROM public.selection_campaigns WHERE id = v_el.campaign_id;
  IF v_c.status <> 'OPEN' THEN
    RAISE EXCEPTION 'La campagne n''est pas ouverte aux sélections.';
  END IF;

  v_had_sub := EXISTS (
    SELECT 1 FROM public.parrain_submissions WHERE eligible_parrain_id = p_eligible
  );

  SELECT coalesce(array_agg(x ORDER BY o), '{}') INTO v_ids
  FROM (
    SELECT t.x AS x, min(t.o) AS o
    FROM unnest(coalesce(p_filleul_ids, '{}')) WITH ORDINALITY AS t(x, o)
    GROUP BY t.x
  ) s;

  IF coalesce(array_length(v_ids, 1), 0) < 1 THEN
    RAISE EXCEPTION 'Sélectionnez au moins un filleul.';
  END IF;

  -- Libérer uniquement les filleuls retirés par ce parrain lors de cette modification
  FOR v_removed_id IN
    SELECT ca.filleul_id
    FROM public.campaign_allocations ca
    WHERE ca.campaign_id = v_el.campaign_id
      AND ca.eligible_parrain_id = p_eligible
      AND ca.status = 'RESERVED'
      AND NOT (ca.filleul_id = ANY(v_ids))
  LOOP
    UPDATE public.campaign_allocations
    SET status = 'RELEASED',
        released_at = now(),
        reason = 'Retiré par le parrain lors de la modification',
        updated_at = now()
    WHERE campaign_id = v_el.campaign_id
      AND eligible_parrain_id = p_eligible
      AND filleul_id = v_removed_id
      AND status = 'RESERVED';

    UPDATE public.parrain_preferences
    SET status = 'WITHDRAWN', updated_at = now()
    WHERE campaign_id = v_el.campaign_id
      AND eligible_parrain_id = p_eligible
      AND filleul_id = v_removed_id
      AND status IN ('ACTIVE', 'RETAINED');

    PERFORM public._sync_campaign_alloc_to_live_assignment(
      v_el.campaign_id, v_removed_id, NULL, 'Retiré par le parrain lors de la modification', NULL
    );

    PERFORM public.log_parrain_activity(
      v_el.campaign_id, p_eligible, v_removed_id, NULL, v_el.family,
      'FILLEUL_REMOVED', jsonb_build_object('during_edit', v_had_sub)
    );
  END LOOP;

  -- Ajouter les nouveaux filleuls choisis (toute filière autorisée, exclusivité atomique)
  FOREACH v_id IN ARRAY v_ids LOOP
    SELECT * INTO v_f FROM public.participants WHERE id = v_id;
    IF NOT FOUND OR v_f.role <> 'FILLEUL' THEN
      RAISE EXCEPTION 'Étudiant non éligible comme filleul.';
    END IF;
    IF v_f.id = v_el.participant_id THEN
      RAISE EXCEPTION 'Auto-attribution interdite.';
    END IF;

    IF EXISTS (
      SELECT 1 FROM public.campaign_allocations ca
      WHERE ca.campaign_id = v_el.campaign_id
        AND ca.eligible_parrain_id = p_eligible
        AND ca.filleul_id = v_id
        AND ca.status IN ('RESERVED', 'VALIDATED')
    ) THEN
      CONTINUE;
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

    PERFORM public._sync_campaign_alloc_to_live_assignment(
      v_el.campaign_id, v_id, p_eligible, 'Choix direct du parrain', NULL
    );

    PERFORM public.log_parrain_activity(
      v_el.campaign_id, p_eligible, v_id, NULL, v_el.family,
      'FILLEUL_SELECTED', jsonb_build_object('filleul_name', v_f.full_name, 'filleul_family', v_f.family)
    );
  END LOOP;

  -- Synchroniser les préférences actives (sans plafond)
  FOREACH v_id IN ARRAY v_ids LOOP
    v_rank := v_rank + 1;
    INSERT INTO public.parrain_preferences (campaign_id, eligible_parrain_id, filleul_id, rank, status)
    VALUES (v_el.campaign_id, p_eligible, v_id, v_rank, 'RETAINED')
    ON CONFLICT (campaign_id, eligible_parrain_id, filleul_id)
    DO UPDATE SET status = 'RETAINED', rank = EXCLUDED.rank, updated_at = now();
  END LOOP;

  INSERT INTO public.parrain_submissions (eligible_parrain_id, campaign_id)
  VALUES (p_eligible, v_el.campaign_id)
  ON CONFLICT (eligible_parrain_id)
  DO UPDATE SET updated_at = now(), submit_count = public.parrain_submissions.submit_count + 1;

  PERFORM public.log_parrain_activity(
    v_el.campaign_id, p_eligible, NULL, NULL, v_el.family,
    CASE WHEN v_had_sub THEN 'SELECTION_MODIFIED' ELSE 'SELECTION_CONFIRMED' END,
    jsonb_build_object('count', coalesce(array_length(v_ids, 1), 0))
  );

  RETURN jsonb_build_object('reserved', coalesce(array_length(v_ids, 1), 0), 'modified', v_had_sub);
END;
$function$;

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
  v_c       public.selection_campaigns%ROWTYPE;
  v_fam     TEXT;
  v_p_id    UUID;
  v_f_id    UUID;
  v_placed  INTEGER := 0;
  v_gi_cnt  INTEGER := 0;
  v_grt_cnt INTEGER := 0;
  v_has_non_choosers BOOLEAN;
BEGIN
  SELECT * INTO v_c FROM public.selection_campaigns WHERE id = p_campaign FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Campagne introuvable.';
  END IF;

  FOREACH v_fam IN ARRAY ARRAY['GI', 'GRT'] LOOP
    -- Phase 1 : Chaque parrain actif de la famille qui n'a RIEN choisi / reçu obtient en priorité 1 filleul aléatoire de sa propre famille
    FOR v_p_id IN
      SELECT ep.id
      FROM public.eligible_parrains ep
      WHERE ep.campaign_id = p_campaign
        AND ep.status = 'ACTIVE'
        AND ep.family = v_fam
        AND NOT EXISTS (
          SELECT 1 FROM public.campaign_allocations a
          WHERE a.campaign_id = p_campaign
            AND a.eligible_parrain_id = ep.id
            AND a.status IN ('RESERVED', 'VALIDATED')
        )
      ORDER BY random()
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
      ORDER BY random()
      LIMIT 1;

      EXIT WHEN v_f_id IS NULL;

      INSERT INTO public.campaign_allocations (
        campaign_id, filleul_id, eligible_parrain_id, source, status, created_by, reason
      ) VALUES (
        p_campaign, v_f_id, v_p_id, 'AUTO_PROPOSAL', 'RESERVED', p_admin,
        'Attribution aléatoire (parrain sans choix formulaire)'
      );

      PERFORM public._sync_campaign_alloc_to_live_assignment(
        p_campaign, v_f_id, v_p_id, 'Attribution aléatoire de fin de campagne', p_admin
      );
      PERFORM public._campaign_hist(
        p_campaign, v_f_id, NULL, v_p_id, 'AUTO_ALLOCATED',
        'Attribution aléatoire (parrain sans choix formulaire)', p_admin
      );
      PERFORM public.log_parrain_activity(
        p_campaign, v_p_id, v_f_id, p_admin, v_fam,
        'AUTO_DISTRIBUTED', jsonb_build_object('phase', 1)
      );

      v_placed := v_placed + 1;
      IF v_fam = 'GI' THEN v_gi_cnt := v_gi_cnt + 1; ELSE v_grt_cnt := v_grt_cnt + 1; END IF;
    END LOOP;

    -- Vérifier s'il existe des parrains de cette famille qui n'avaient rien choisi via le formulaire
    SELECT EXISTS (
      SELECT 1
      FROM public.eligible_parrains ep
      WHERE ep.campaign_id = p_campaign
        AND ep.status = 'ACTIVE'
        AND ep.family = v_fam
        AND NOT EXISTS (
          SELECT 1 FROM public.campaign_allocations ca
          WHERE ca.campaign_id = p_campaign
            AND ca.eligible_parrain_id = ep.id
            AND ca.source = 'PARRAIN_CHOICE'
            AND ca.status IN ('RESERVED', 'VALIDATED')
        )
    ) INTO v_has_non_choosers;

    -- Phase 2 : Répartir les filleuls restants de la famille de façon équilibrée et aléatoire
    -- Priorité aux parrains qui n'ont pas choisi via le formulaire ; sinon tous les parrains actifs de la famille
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
      ORDER BY random()
      LIMIT 1;

      EXIT WHEN v_f_id IS NULL;

      IF v_has_non_choosers THEN
        SELECT ep.id INTO v_p_id
        FROM public.eligible_parrains ep
        LEFT JOIN public.campaign_allocations a
          ON a.eligible_parrain_id = ep.id
         AND a.campaign_id = p_campaign
         AND a.status IN ('RESERVED', 'VALIDATED')
        WHERE ep.campaign_id = p_campaign
          AND ep.status = 'ACTIVE'
          AND ep.family = v_fam
          AND NOT EXISTS (
            SELECT 1 FROM public.campaign_allocations pc
            WHERE pc.campaign_id = p_campaign
              AND pc.eligible_parrain_id = ep.id
              AND pc.source = 'PARRAIN_CHOICE'
              AND pc.status IN ('RESERVED', 'VALIDATED')
          )
        GROUP BY ep.id
        ORDER BY count(a.id) ASC, random()
        LIMIT 1;
      ELSE
        SELECT ep.id INTO v_p_id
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
      END IF;

      EXIT WHEN v_p_id IS NULL;

      INSERT INTO public.campaign_allocations (
        campaign_id, filleul_id, eligible_parrain_id, source, status, created_by, reason
      ) VALUES (
        p_campaign, v_f_id, v_p_id, 'AUTO_PROPOSAL', 'RESERVED', p_admin,
        'Attribution aléatoire équilibrée (fin de campagne)'
      );

      PERFORM public._sync_campaign_alloc_to_live_assignment(
        p_campaign, v_f_id, v_p_id, 'Attribution aléatoire de fin de campagne', p_admin
      );
      PERFORM public._campaign_hist(
        p_campaign, v_f_id, NULL, v_p_id, 'AUTO_ALLOCATED',
        'Attribution aléatoire équilibrée (fin de campagne)', p_admin
      );
      PERFORM public.log_parrain_activity(
        p_campaign, v_p_id, v_f_id, p_admin, v_fam,
        'AUTO_DISTRIBUTED', jsonb_build_object('phase', 2)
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
$function$;

CREATE OR REPLACE FUNCTION public.admin_campaign_transition(
  p_campaign uuid,
  p_to text,
  p_admin uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_c      public.selection_campaigns%ROWTYPE;
  v_active INTEGER;
  v_released INTEGER := 0;
BEGIN
  SELECT * INTO v_c FROM public.selection_campaigns WHERE id = p_campaign FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Campagne introuvable.';
  END IF;

  IF NOT (
    (v_c.status = 'PREPARATION' AND p_to = 'OPEN')
    OR (v_c.status = 'OPEN' AND p_to = 'CLOSED')
    OR (v_c.status IN ('CLOSED', 'RESOLUTION', 'VALIDATION', 'FINALIZED') AND p_to = 'OPEN')
    OR (v_c.status = 'CLOSED' AND p_to = 'RESOLUTION')
    OR (v_c.status = 'RESOLUTION' AND p_to = 'VALIDATION')
    OR (v_c.status = 'VALIDATION' AND p_to = 'RESOLUTION')
  ) THEN
    RAISE EXCEPTION 'Transition interdite : % -> %.', v_c.status, p_to;
  END IF;

  IF p_to = 'OPEN' THEN
    -- S'assurer que tous les parrains PARRAIN en base sont bien autorisés sur la campagne
    INSERT INTO public.eligible_parrains (campaign_id, participant_id, family, status, added_by)
    SELECT p_campaign, p.id, COALESCE(p.family, 'GI'), 'ACTIVE', p_admin
    FROM public.participants p
    WHERE p.role = 'PARRAIN' AND p.family IN ('GI', 'GRT')
    ON CONFLICT (campaign_id, participant_id)
    DO UPDATE SET status = 'ACTIVE', removed_at = NULL, family = EXCLUDED.family;

    SELECT count(*) INTO v_active
    FROM public.eligible_parrains
    WHERE campaign_id = p_campaign AND status = 'ACTIVE';
    IF v_active = 0 THEN
      RAISE EXCEPTION 'Impossible d''ouvrir la campagne : aucun parrain autorisé n''a été trouvé.';
    END IF;

    -- Lors d'une réouverture (ex: depuis FINALIZED ou CLOSED), préserver TOUTES les attributions formulaire/manuelles
    -- et libérer uniquement d'éventuelles attributions automatiques pour rendre ces filleuls à nouveau choisissables.
    IF v_c.status IN ('CLOSED', 'RESOLUTION', 'VALIDATION', 'FINALIZED') THEN
      UPDATE public.campaign_allocations
      SET status = 'RESERVED', updated_at = now()
      WHERE campaign_id = p_campaign
        AND source IN ('PARRAIN_CHOICE', 'ADMIN_MANUAL')
        AND status = 'VALIDATED';

      PERFORM set_config('app.skip_assignment_sync', '1', true);

      UPDATE public.assignments a
      SET status = 'REVOKED',
          ended_at = now(),
          ended_by = p_admin,
          change_reason = 'Campagne réouverte : attribution automatique libérée',
          updated_at = now()
      WHERE a.status = 'ACTIVE'
        AND a.filleul_id IN (
          SELECT ca.filleul_id
          FROM public.campaign_allocations ca
          WHERE ca.campaign_id = p_campaign
            AND ca.source = 'AUTO_PROPOSAL'
            AND ca.status IN ('RESERVED', 'VALIDATED')
        );

      UPDATE public.campaign_allocations
      SET status = 'RELEASED',
          released_at = now(),
          released_by_admin = p_admin,
          reason = 'Libérée lors de la réouverture de la campagne',
          updated_at = now()
      WHERE campaign_id = p_campaign
        AND source = 'AUTO_PROPOSAL'
        AND status IN ('RESERVED', 'VALIDATED');

      GET DIAGNOSTICS v_released = ROW_COUNT;

      PERFORM set_config('app.skip_assignment_sync', '0', true);
    END IF;

    UPDATE public.selection_campaigns
    SET status = 'OPEN',
        opened_at = COALESCE(opened_at, now()),
        closed_at = NULL,
        finalized_at = NULL,
        form_link_active = CASE WHEN form_token IS NOT NULL THEN true ELSE form_link_active END
    WHERE id = p_campaign;
  ELSE
    UPDATE public.selection_campaigns
    SET status = p_to,
        closed_at = CASE WHEN p_to = 'CLOSED' THEN now() ELSE closed_at END
    WHERE id = p_campaign;
  END IF;

  PERFORM public._campaign_audit(
    p_admin, 'CAMPAIGN_STATUS_CHANGED', 'campaign', p_campaign,
    jsonb_build_object('from', v_c.status, 'to', p_to),
    jsonb_build_object('auto_released_on_reopen', v_released)
  );

  RETURN jsonb_build_object('status', p_to, 'auto_released_on_reopen', v_released);
END;
$function$;

CREATE OR REPLACE FUNCTION public.campaign_overview(p_campaign uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_fam  TEXT;
  v_res  JSONB := '{}'::jsonb;
  v_p    INTEGER;
  v_f    INTEGER;
  v_sub  INTEGER;
  v_alloc INTEGER;
  v_zero INTEGER;
  v_full INTEGER;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.selection_campaigns WHERE id = p_campaign) THEN
    RETURN NULL;
  END IF;

  FOREACH v_fam IN ARRAY ARRAY['GI', 'GRT'] LOOP
    SELECT count(*) INTO v_p
    FROM public.eligible_parrains
    WHERE campaign_id = p_campaign AND status = 'ACTIVE' AND family = v_fam;

    SELECT count(*) INTO v_f
    FROM public.participants
    WHERE role = 'FILLEUL' AND family = v_fam;

    SELECT count(*) INTO v_sub
    FROM public.parrain_submissions s
    JOIN public.eligible_parrains e ON e.id = s.eligible_parrain_id AND e.status = 'ACTIVE'
    WHERE s.campaign_id = p_campaign AND e.family = v_fam;

    SELECT count(*) INTO v_alloc
    FROM public.campaign_allocations a
    JOIN public.participants f ON f.id = a.filleul_id
    WHERE a.campaign_id = p_campaign AND a.status IN ('RESERVED', 'VALIDATED') AND f.family = v_fam;

    SELECT count(*) INTO v_zero
    FROM public.eligible_parrains e
    WHERE e.campaign_id = p_campaign AND e.status = 'ACTIVE' AND e.family = v_fam
      AND NOT EXISTS (
        SELECT 1 FROM public.campaign_allocations a
        WHERE a.eligible_parrain_id = e.id AND a.status IN ('RESERVED', 'VALIDATED')
      );

    v_full := 0;

    v_res := v_res || jsonb_build_object(
      v_fam,
      jsonb_build_object(
        'parrains_total', v_p,
        'filleuls_total', v_f,
        'parrains_submitted', v_sub,
        'parrains_not_participated', GREATEST(v_p - v_sub, 0),
        'filleuls_selected', v_alloc,
        'filleuls_unallocated', GREATEST(v_f - v_alloc, 0),
        'conflicts', 0,
        'parrains_zero', v_zero,
        'parrains_full', v_full,
        'allocations_to_validate', v_alloc,
        'max_per_parrain', NULL,
        'min_parrains_needed', CASE WHEN v_f > 0 THEN 1 ELSE 0 END,
        'feasible', (v_p > 0 OR v_f = 0)
      )
    );
  END LOOP;

  RETURN v_res;
END;
$function$;

CREATE OR REPLACE FUNCTION public.campaign_validation_report(p_campaign uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_fam      TEXT;
  v_p        INTEGER;
  v_f        INTEGER;
  v_alloc    INTEGER;
  v_zero     INTEGER;
  v_unalloc  INTEGER;
  v_errs     JSONB;
  v_all      JSONB := '[]'::jsonb;
  v_fams     JSONB := '{}'::jsonb;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.selection_campaigns WHERE id = p_campaign) THEN
    RETURN NULL;
  END IF;

  FOREACH v_fam IN ARRAY ARRAY['GI', 'GRT'] LOOP
    v_errs := '[]'::jsonb;

    SELECT count(*) INTO v_p
    FROM public.eligible_parrains
    WHERE campaign_id = p_campaign AND status = 'ACTIVE' AND family = v_fam;

    SELECT count(*) INTO v_f
    FROM public.participants
    WHERE role = 'FILLEUL' AND family = v_fam;

    SELECT count(*) INTO v_alloc
    FROM public.campaign_allocations a
    JOIN public.participants f ON f.id = a.filleul_id
    WHERE a.campaign_id = p_campaign AND a.status IN ('RESERVED', 'VALIDATED') AND f.family = v_fam;

    SELECT count(*) INTO v_zero
    FROM public.eligible_parrains e
    WHERE e.campaign_id = p_campaign AND e.status = 'ACTIVE' AND e.family = v_fam
      AND NOT EXISTS (
        SELECT 1 FROM public.campaign_allocations a
        WHERE a.eligible_parrain_id = e.id AND a.status IN ('RESERVED', 'VALIDATED')
      );

    v_unalloc := GREATEST(v_f - v_alloc, 0);

    IF v_f > 0 AND v_p = 0 THEN
      v_errs := v_errs || to_jsonb(format('%s : aucun parrain autorisé alors que %s filleul(s) existent.', v_fam, v_f));
    END IF;

    v_fams := v_fams || jsonb_build_object(
      v_fam,
      jsonb_build_object(
        'parrains', v_p,
        'filleuls', v_f,
        'allocated', v_alloc,
        'parrains_zero', v_zero,
        'parrains_over_cap', 0,
        'unallocated', v_unalloc,
        'max_per_parrain', NULL,
        'feasible', (v_p > 0 OR v_f = 0),
        'errors', v_errs
      )
    );
    v_all := v_all || v_errs;
  END LOOP;

  RETURN jsonb_build_object(
    'ready', jsonb_array_length(v_all) = 0,
    'errors', v_all,
    'families', v_fams
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.admin_finalize_campaign(
  p_campaign uuid,
  p_admin uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_c      public.selection_campaigns%ROWTYPE;
  v_report JSONB;
  v_auto   JSONB;
  v_n      INTEGER := 0;
BEGIN
  SELECT * INTO v_c FROM public.selection_campaigns WHERE id = p_campaign FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Campagne introuvable.';
  END IF;
  IF v_c.status NOT IN ('OPEN', 'CLOSED', 'RESOLUTION', 'VALIDATION') THEN
    RAISE EXCEPTION 'La campagne ne peut être validée depuis l''état %.', v_c.status;
  END IF;

  v_report := public.campaign_validation_report(p_campaign);
  IF NOT (v_report ->> 'ready')::boolean THEN
    RAISE EXCEPTION 'Validation bloquée : %', (v_report -> 'errors')::text;
  END IF;

  -- Attribuer aléatoirement des filleuls de leur propre filière aux parrains qui n'ont rien choisi
  v_auto := public.campaign_auto_distribute_remaining(p_campaign, p_admin);

  -- Valider toutes les allocations de la campagne
  UPDATE public.campaign_allocations
  SET status = 'VALIDATED', updated_at = now()
  WHERE campaign_id = p_campaign AND status = 'RESERVED';

  SELECT count(*) INTO v_n
  FROM public.campaign_allocations
  WHERE campaign_id = p_campaign AND status = 'VALIDATED';

  -- S'assurer que toutes les allocations validées ont leur attribution ACTIVE dans assignments
  PERFORM set_config('app.skip_assignment_sync', '1', true);

  INSERT INTO public.assignments (
    filleul_id, parrain_id, parrain_phone_raw, parrain_phone_normalized,
    matching_status, status, created_by, change_reason, campaign_id
  )
  SELECT al.filleul_id, ep.participant_id,
         coalesce(pp.phone_raw, pp.phone), pp.normalized_phone,
         'CAMPAIGN', 'ACTIVE', p_admin,
         'Campagne « ' || v_c.name || ' » (' || al.source || ')', p_campaign
  FROM public.campaign_allocations al
  JOIN public.eligible_parrains ep ON ep.id = al.eligible_parrain_id
  JOIN public.participants pp ON pp.id = ep.participant_id
  WHERE al.campaign_id = p_campaign
    AND al.status = 'VALIDATED'
    AND NOT EXISTS (
      SELECT 1 FROM public.assignments a
      WHERE a.filleul_id = al.filleul_id AND a.status = 'ACTIVE'
    );

  PERFORM set_config('app.skip_assignment_sync', '0', true);

  INSERT INTO public.activity_logs (campaign_id, eligible_parrain_id, filleul_id, admin_id, family, event_type, metadata)
  SELECT p_campaign, al.eligible_parrain_id, al.filleul_id, p_admin, ep.family, 'ALLOCATION_VALIDATED', jsonb_build_object('source', al.source)
  FROM public.campaign_allocations al
  JOIN public.eligible_parrains ep ON ep.id = al.eligible_parrain_id
  WHERE al.campaign_id = p_campaign AND al.status = 'VALIDATED';

  UPDATE public.selection_campaigns
  SET status = 'FINALIZED',
      closed_at = COALESCE(closed_at, now()),
      finalized_at = now(),
      form_link_active = false
  WHERE id = p_campaign;

  PERFORM public._campaign_audit(
    p_admin, 'CAMPAIGN_FINALIZED', 'campaign', p_campaign,
    jsonb_build_object('assignments_total', v_n, 'auto_distributed', v_auto), NULL
  );

  RETURN jsonb_build_object('assignments_created', v_n, 'auto_distributed', v_auto);
END;
$function$;

-- Permissions strictes : service_role uniquement sur les RPC SECURITY DEFINER
REVOKE ALL ON FUNCTION public.parrain_save_selection(uuid, uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.parrain_save_selection(uuid, uuid[]) TO service_role;

REVOKE ALL ON FUNCTION public.campaign_auto_distribute_remaining(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.campaign_auto_distribute_remaining(uuid, uuid) TO service_role;

REVOKE ALL ON FUNCTION public.admin_campaign_transition(uuid, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_campaign_transition(uuid, text, uuid) TO service_role;

REVOKE ALL ON FUNCTION public.campaign_overview(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.campaign_overview(uuid) TO service_role;

REVOKE ALL ON FUNCTION public.campaign_validation_report(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.campaign_validation_report(uuid) TO service_role;

REVOKE ALL ON FUNCTION public.admin_finalize_campaign(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_finalize_campaign(uuid, uuid) TO service_role;

REVOKE ALL ON FUNCTION public._sync_campaign_alloc_to_live_assignment(uuid, uuid, uuid, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._sync_campaign_alloc_to_live_assignment(uuid, uuid, uuid, text, uuid) TO service_role;

REVOKE ALL ON FUNCTION public.trg_assignments_sync_to_active_campaign() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.trg_assignments_sync_to_active_campaign() TO service_role;
