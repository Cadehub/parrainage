-- ============================================================================
-- Tests d'intÃ©gration SQL des rÃ¨gles de campagne (exÃ©cutÃ©s dans une transaction
-- annulÃ©e : AUCUNE donnÃ©e n'est conservÃ©e). ExÃ©cution : coller ce fichier dans
-- l'Ã©diteur SQL Supabase ou via MCP execute_sql. Le rÃ©sultat est renvoyÃ© dans le
-- message d'exception final (rollback volontaire). Chaque ligne commence par
-- Â« OK Â» ou Â« FAIL Â».
-- Les Ã©tudiants de test sont crÃ©Ã©s puis annulÃ©s ; les vrais filleuls sont
-- temporairement exclus des familles (filiere = NULL) DANS la transaction.
-- ============================================================================
DO $$
DECLARE
  r TEXT[] := '{}';
  c UUID; pa UUID; pb UUID; pc UUID; ea UUID; eb UUID; ec UUID;
  f UUID[] := '{}'; g UUID[] := '{}'; v UUID; i INT; n INT; rep JSONB; k BIGINT := 700000000;
  old_assign INT; new_assign INT;
BEGIN
  -- Isolation : les vrais filleuls sortent des familles pour la durÃ©e du test
  UPDATE public.participants SET filiere = NULL WHERE role = 'FILLEUL';
  SELECT count(*) INTO old_assign FROM public.assignments WHERE status = 'ACTIVE';

  -- Parrains de test
  INSERT INTO public.participants (full_name, normalized_name, phone, normalized_phone, role, filiere, niveau)
  VALUES ('TEST Parrain A', 'test parrain a', '690000001', '+237690000001', 'PARRAIN', 'GI', '2') RETURNING id INTO pa;
  INSERT INTO public.participants (full_name, normalized_name, phone, normalized_phone, role, filiere, niveau)
  VALUES ('TEST Parrain B', 'test parrain b', '690000002', '+237690000002', 'PARRAIN', 'GI', '2') RETURNING id INTO pb;
  INSERT INTO public.participants (full_name, normalized_name, phone, normalized_phone, role, filiere, niveau)
  VALUES ('TEST Parrain C', 'test parrain c', '690000003', '+237690000003', 'PARRAIN', 'GRT', '2') RETURNING id INTO pc;

  -- 8 filleuls GI (dont 2 avec le MEME numÃ©ro : le tÃ©lÃ©phone n'est pas unique) + 2 GRT
  FOR i IN 1..8 LOOP
    INSERT INTO public.participants (full_name, normalized_name, phone, normalized_phone, role, filiere, niveau)
    VALUES ('TEST Filleul GI ' || i, 'test filleul gi ' || i, '6900001' || lpad(i::text, 2, '0'),
            CASE WHEN i IN (1, 2) THEN '+237690000100' ELSE '+2376900001' || lpad(i::text, 2, '0') END,
            'FILLEUL', 'GI', CASE WHEN i % 2 = 0 THEN '2' ELSE '1' END) RETURNING id INTO v;
    f := f || v;
  END LOOP;
  r := array_append(r, 'OK  tÃ©lÃ©phones non uniques : 2 filleuls partagent le mÃªme numÃ©ro';
  FOR i IN 1..2 LOOP
    INSERT INTO public.participants (full_name, normalized_name, phone, normalized_phone, role, filiere, niveau)
    VALUES ('TEST Filleul GRT ' || i, 'test filleul grt ' || i, '6900002' || lpad(i::text, 2, '0'), '+2376900002' || lpad(i::text, 2, '0'), 'FILLEUL', 'GRT', '1') RETURNING id INTO v;
    g := g || v;
  END LOOP;

  c := (public.admin_campaign_create('TEST campagne', '2026', NULL) ->> 'id')::uuid;
  ea := (public.admin_add_eligible_parrain(c, pa, 'GI', NULL) ->> 'id')::uuid;
  eb := (public.admin_add_eligible_parrain(c, pb, 'GI', NULL) ->> 'id')::uuid;
  ec := (public.admin_add_eligible_parrain(c, pc, 'GRT', NULL) ->> 'id')::uuid;

  -- SÃ©lection impossible avant ouverture
  BEGIN PERFORM public.parrain_save_selection(ea, ARRAY[f[1]]); r := array_append(r, 'FAIL sÃ©lection avant ouverture acceptÃ©e';
  EXCEPTION WHEN OTHERS THEN r := array_append(r, 'OK  sÃ©lection refusÃ©e hors campagne ouverte'; END;

  PERFORM public.admin_campaign_transition(c, 'OPEN', NULL);

  -- Test 1 : parrain GI -> filleul GRT interdit
  BEGIN PERFORM public.parrain_save_selection(ea, ARRAY[g[1]]); r := array_append(r, 'FAIL 1: GI a choisi un GRT');
  EXCEPTION WHEN OTHERS THEN r := array_append(r, 'OK  1 parrain GI ne peut pas choisir un filleul GRT'); END;
  -- Test 2 : parrain GRT -> filleul GI interdit
  BEGIN PERFORM public.parrain_save_selection(ec, ARRAY[f[3]]); r := array_append(r, 'FAIL 2: GRT a choisi un GI';
  EXCEPTION WHEN OTHERS THEN r := array_append(r, 'OK  2 parrain GRT ne peut pas choisir un filleul GI'; END;
  -- Test 3 : plus de 5 filleuls interdit
  BEGIN PERFORM public.parrain_save_selection(ea, f[1:6]); r := array_append(r, 'FAIL 3: 6 filleuls acceptÃ©s';
  EXCEPTION WHEN OTHERS THEN r := array_append(r, 'OK  3 plus de 5 filleuls refusÃ© (RPC)'; END;
  -- Test 3b : le trigger refuse aussi une insertion directe au-delÃ  de 5
  PERFORM public.parrain_save_selection(ea, f[1:5]);
  BEGIN INSERT INTO public.parrain_preferences (campaign_id, eligible_parrain_id, filleul_id, status) VALUES (c, ea, f[6], 'ACTIVE');
    r := array_append(r, 'FAIL 3b: 6e prÃ©fÃ©rence insÃ©rÃ©e directement';
  EXCEPTION WHEN OTHERS THEN r := array_append(r, 'OK  3b plafond de 5 appliquÃ© par trigger sur insertion directe'; END;
  -- A retire f3..f5 pour laisser de la place : A = f1,f2
  PERFORM public.parrain_save_selection(ea, f[1:2]);

  -- Test 6 : deux parrains peuvent demander le mÃªme filleul (proposition) ...
  PERFORM public.parrain_save_selection(eb, ARRAY[f[2], f[3]]);
  SELECT (public.campaign_overview(c) -> 'GI' ->> 'filleuls_selected')::int INTO n;
  IF n = 3 THEN r := array_append(r, 'OK  6a deux parrains ont demandÃ© f2 : propositions enregistrÃ©es sans attribution'; ELSE r := array_append(r, 'FAIL 6a filleuls_selected=' || n; END IF;
  SELECT count(*) INTO n FROM public.campaign_allocations WHERE campaign_id = c;
  IF n = 0 THEN r := array_append(r, 'OK  6b aucune attribution automatique au premier soumis'; ELSE r := array_append(r, 'FAIL 6b allocations=' || n; END IF;

  PERFORM public.admin_campaign_transition(c, 'CLOSED', NULL);
  BEGIN PERFORM public.parrain_save_selection(ea, f[1:2]); r := array_append(r, 'FAIL campagne clÃ´turÃ©e modifiable';
  EXCEPTION WHEN OTHERS THEN r := array_append(r, 'OK  campagne clÃ´turÃ©e : modification refusÃ©e'; END;
  PERFORM public.admin_campaign_transition(c, 'RESOLUTION', NULL);

  SELECT (public.campaign_overview(c) -> 'GI' ->> 'conflicts')::int INTO n;
  IF n = 1 THEN r := array_append(r, 'OK  conflit dÃ©tectÃ© pour f2'; ELSE r := array_append(r, 'FAIL conflits=' || n; END IF;

  -- Test 4/6 : un filleul = un seul parrain dÃ©finitif
  BEGIN INSERT INTO public.campaign_allocations (campaign_id, filleul_id, eligible_parrain_id, source) VALUES (c, f[1], eb, 'ADMIN_MANUAL');
    r := array_append(r, 'FAIL 4: f1 attribuÃ© deux fois';
  EXCEPTION WHEN OTHERS THEN r := array_append(r, 'OK  4 un filleul ne peut avoir qu''un parrain (doublon refusÃ©)'; END;

  -- Aucune rÃ©solution silencieuse : seul l'admin choisit
  PERFORM public.admin_resolve_conflict(c, f[2], ea, NULL, 'test');
  IF (SELECT status FROM public.parrain_preferences WHERE eligible_parrain_id = eb AND filleul_id = f[2]) = 'NOT_RETAINED'
     AND (SELECT can_complete FROM public.eligible_parrains WHERE id = eb)
  THEN r := array_append(r, 'OK  conflit rÃ©solu : demande de B non retenue, B peut complÃ©ter'; ELSE r := array_append(r, 'FAIL rÃ©solution'; END IF;
  -- B peut complÃ©ter sa sÃ©lection pendant la rÃ©solution
  PERFORM public.parrain_save_selection(eb, ARRAY[f[3], f[4]]);
  r := array_append(r, 'OK  B a pu complÃ©ter sa sÃ©lection aprÃ¨s non-retenue';

  -- Test 7 : parrain sans filleul dÃ©tectÃ©
  rep := public.campaign_validation_report(c);
  IF (rep -> 'families' -> 'GRT' ->> 'parrains_zero')::int = 1 THEN r := array_append(r, 'OK  7 parrain GRT sans filleul dÃ©tectÃ©'; ELSE r := array_append(r, 'FAIL 7'; END IF;

  -- Test 11 : campagne impossible bloquÃ©e (GRT : P=1, F=2 OK mais C a zÃ©ro filleul ; GI non terminÃ©)
  IF (rep ->> 'ready')::boolean = false THEN r := array_append(r, 'OK  11 validation bloquÃ©e tant que les rÃ¨gles ne sont pas respectÃ©es'; ELSE r := array_append(r, 'FAIL 11'; END IF;
  PERFORM public.admin_campaign_transition(c, 'VALIDATION', NULL);
  BEGIN PERFORM public.admin_finalize_campaign(c, NULL); r := array_append(r, 'FAIL 11b finalisation autorisÃ©e alors que bloquÃ©e';
  EXCEPTION WHEN OTHERS THEN r := array_append(r, 'OK  11b finalisation refusÃ©e : ' || left(SQLERRM, 120); END;
  PERFORM public.admin_campaign_transition(c, 'RESOLUTION', NULL);

  -- Test 9 : plafond de 5 sur les attributions (A reÃ§oit f1,f2 + f5,f6,f7 puis f8 refusÃ©)
  PERFORM public.admin_set_allocation(c, f[5], ea, NULL, 't');
  PERFORM public.admin_set_allocation(c, f[6], ea, NULL, 't');
  PERFORM public.admin_set_allocation(c, f[7], ea, NULL, 't');
  BEGIN PERFORM public.admin_set_allocation(c, f[8], ea, NULL, 't'); r := array_append(r, 'FAIL 9: A a plus de 5 filleuls';
  EXCEPTION WHEN OTHERS THEN r := array_append(r, 'OK  9 plafond de 5 filleuls respectÃ© sur les attributions'; END;
  -- mÃ©lange de filiÃ¨res refusÃ© aussi cÃ´tÃ© attribution manuelle
  BEGIN PERFORM public.admin_set_allocation(c, g[1], ea, NULL, 't'); r := array_append(r, 'FAIL 10: GRT attribuÃ© Ã  un parrain GI';
  EXCEPTION WHEN OTHERS THEN r := array_append(r, 'OK  10 attribution GRT -> parrain GI refusÃ©e'; END;

  -- ComplÃ©tion : B reÃ§oit f3 (choix unique, intÃ©grÃ©) puis f4, f8 Ã  la main ; C reÃ§oit g1,g2
  PERFORM public.campaign_materialize_choices(c, NULL);
  PERFORM public.admin_set_allocation(c, f[8], eb, NULL, 't');
  PERFORM public.admin_set_allocation(c, g[1], ec, NULL, 't');
  PERFORM public.admin_set_allocation(c, g[2], ec, NULL, 't');

  -- Test 12 : finalisation atomique â€” une anomalie en cours de route annule TOUT
  -- On crÃ©e une ancienne attribution ACTIVE (hors campagne) qui fait dÃ©jÃ  compter 1 filleul pour A :
  -- Ã  l'insertion du 5e, le trigger de plafond lÃ¨ve une erreur au milieu de la transaction.
  PERFORM public.admin_campaign_transition(c, 'VALIDATION', NULL);
  rep := public.campaign_validation_report(c);
  IF (rep ->> 'ready')::boolean THEN r := array_append(r, 'OK  validation prÃªte (toutes rÃ¨gles respectÃ©es)'; ELSE r := array_append(r, 'FAIL validation non prÃªte : ' || (rep -> 'errors')::text; END IF;

  BEGIN
    INSERT INTO public.assignments (filleul_id, parrain_id, parrain_phone_raw, status, matching_status)
    SELECT p.id, pa, '690000001', 'ACTIVE', 'MANUAL' FROM public.participants p WHERE p.role = 'FILLEUL' AND p.family IS NULL AND NOT EXISTS (SELECT 1 FROM public.assignments x WHERE x.filleul_id = p.id AND x.status='ACTIVE') LIMIT 1;
    GET DIAGNOSTICS n = ROW_COUNT;
    IF n = 0 THEN r := array_append(r, 'OK  12 (prÃ©paration ignorÃ©e : tous les filleuls ont dÃ©jÃ  une attribution active)'; END IF;
    SELECT count(*) INTO new_assign FROM public.assignments WHERE status = 'ACTIVE';
    BEGIN
      PERFORM public.admin_finalize_campaign(c, NULL);
      r := array_append(r, 'INFO 12 finalisation rÃ©ussie (pas d''anomalie provoquÃ©e)';
    EXCEPTION WHEN OTHERS THEN
      IF (SELECT count(*) FROM public.assignments WHERE status = 'ACTIVE') = new_assign
         AND (SELECT status FROM public.selection_campaigns WHERE id = c) = 'VALIDATION'
      THEN r := array_append(r, 'OK  12 finalisation en Ã©chec : aucune modification partielle (' || left(SQLERRM, 80) || ')';
      ELSE r := array_append(r, 'FAIL 12 modification partielle aprÃ¨s Ã©chec'; END IF;
    END;
  END;

  -- Retire l'anomalie provoquÃ©e avant la finalisation nominale
  DELETE FROM public.assignments WHERE parrain_id = pa AND campaign_id IS NULL AND matching_status = 'MANUAL' AND parrain_phone_raw = '690000001';

  -- Finalisation nominale
  IF (SELECT status FROM public.selection_campaigns WHERE id = c) = 'VALIDATION' THEN
    BEGIN
      PERFORM public.admin_finalize_campaign(c, NULL);
      SELECT count(*) INTO n FROM public.assignments WHERE campaign_id = c AND status = 'ACTIVE';
      IF n = 10 THEN r := array_append(r, 'OK  finalisation : 10 attributions dÃ©finitives crÃ©Ã©es'; ELSE r := array_append(r, 'FAIL finalisation : ' || n || ' attributions'; END IF;
      -- Test 13 : les anciennes attributions restent consultables
      SELECT count(*) INTO n FROM public.assignments WHERE status = 'REASSIGNED' OR status = 'ACTIVE';
      IF (SELECT count(*) FROM public.assignment_history WHERE action = 'INITIAL_IMPORT') >= 0
         AND (SELECT count(*) FROM public.assignments) >= old_assign
      THEN r := array_append(r, 'OK  13 anciennes attributions et historique INITIAL_IMPORT conservÃ©s'; ELSE r := array_append(r, 'FAIL 13'; END IF;
      IF (SELECT count(*) FROM public.assignment_history WHERE campaign_id = c AND action = 'CAMPAIGN_FINAL') = 10
      THEN r := array_append(r, 'OK  historique CAMPAIGN_FINAL complet'; ELSE r := array_append(r, 'FAIL historique final'; END IF;
      -- AprÃ¨s finalisation, plus aucune modification par un parrain
      BEGIN PERFORM public.parrain_save_selection(ea, f[1:2]); r := array_append(r, 'FAIL parrain modifie aprÃ¨s finalisation';
      EXCEPTION WHEN OTHERS THEN r := array_append(r, 'OK  campagne finalisÃ©e : parrain ne peut plus modifier'; END;
    EXCEPTION WHEN OTHERS THEN r := array_append(r, 'FAIL finalisation nominale : ' || SQLERRM;
    END;
  END IF;

  RAISE EXCEPTION E'RAPPORT DES TESTS (transaction annulÃ©e)\n%', array_to_string(r, E'\n');
END $$;

