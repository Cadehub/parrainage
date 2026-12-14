# Plateforme Officielle de Gestion des Parrainages — IUT de Douala • Département Génie Informatique (Club GI)

Application web institutionnelle bilingue (FR/EN) dédiée à la gestion, la consultation et l'édition des attestations officielles PDF du programme de parrainage du Département de Génie Informatique de l'Institut Universitaire de Technologie (IUT) de l'Université de Douala.

---

## 1. Architecture & Stack Technique

- **Frontend** : Next.js 15 (App Router), React 19, TypeScript (`strict: true`), Tailwind CSS, Framer Motion (respect de `prefers-reduced-motion`), Lucide React, Sonner.
- **Backend** : Next.js Route Handlers sécurisés, validation Zod, gestion centralisée des erreurs, limitation de requêtes (rate limiting), jetons signés HMAC-SHA256 anti-énumération.
- **Base de données & Auth** : Supabase (PostgreSQL + Supabase Auth + Row Level Security).
- **Attestations PDF** : Génération PDF vectorielle côté serveur avec `pdf-lib` au format A4 paysage haute définition, fidèle au modèle officiel Club GI avec intégration directe des deux logos officiels (`public/images/logo_iut.png` et `public/images/logo_gi.png`).
- **Internationalisation** : Dictionnaires typés centralisés FR (par défaut) / EN avec persistance cookie + `localStorage`.
- **Tests automatisés** : Vitest (`npm test`).

> **Données officielles** : Conformément au cahier des charges, aucune fausse attribution ni aucune donnée étudiante fictive n'a été insérée. L'ensemble de l'infrastructure est opérationnel et prêt à accueillir le fichier CSV officiel dès sa réception.

---

## 2. Prérequis

- Node.js `>= 20` (testé avec Node 24)
- Un projet [Supabase](https://supabase.com) (PostgreSQL + Auth)

---

## 3. Configuration de Supabase

1. Créez un projet Supabase sur [https://supabase.com](https://supabase.com).
2. Ouvrez l'éditeur SQL de Supabase (**SQL Editor**) et exécutez dans l'ordre :
   - [`supabase/migrations/001_initial_schema.sql`](supabase/migrations/001_initial_schema.sql) — crée les tables `admin_profiles`, `participants`, `assignments`, `audit_logs`, `import_jobs`, `platform_settings`, les index (dont `pg_trgm`) et les contraintes d'intégrité (un seul parrain actif par filleul, pas d'auto-attribution, validation des rôles par trigger).
   - [`supabase/migrations/002_rls_and_rpcs.sql`](supabase/migrations/002_rls_and_rpcs.sql) — active Row Level Security (RLS) sur toutes les tables (zéro accès public direct aux tables étudiantes) et crée les fonctions RPC transactionnelles (`admin_reassign_filleul`, `admin_revoke_assignment`, `admin_bulk_assign_filleuls`).
3. Dans **Project Settings → API**, récupérez :
   - `Project URL` (`NEXT_PUBLIC_SUPABASE_URL`)
   - `anon public key` (`NEXT_PUBLIC_SUPABASE_ANON_KEY`)
   - `service_role secret key` (`SUPABASE_SERVICE_ROLE_KEY` — strictement côté serveur, jamais exposée au navigateur).
4. Dans **Authentication → Providers → Email**, désactivez l'inscription publique (*Allow new users to sign up* = OFF) afin qu'aucune inscription administrateur publique ne soit possible.

---

## 4. Variables d'environnement

Copiez `.env.example` en `.env.local` :

```bash
cp .env.example .env.local
```

Renseignez ensuite :

```env
NEXT_PUBLIC_SUPABASE_URL=https://VOTRE_PROJET.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=...
SUPABASE_SERVICE_ROLE_KEY=...
ATTESTATION_SIGNING_SECRET=<chaîne aléatoire hexadécimale >= 32 caractères>
NEXT_PUBLIC_APP_URL=http://localhost:3000
```

Générez `ATTESTATION_SIGNING_SECRET` par exemple via :

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

---

## 5. Création du premier administrateur (Procédure sécurisée)

Aucune page d'inscription publique n'existe. Pour créer le premier `SUPER_ADMIN` :

1. Ajoutez temporairement dans `.env.local` (ou passez en variables d'environnement de session) :
   ```env
   INITIAL_ADMIN_EMAIL=admin@clubgi-iut.cm
   INITIAL_ADMIN_PASSWORD=MotDePasseTresRobuste123!
   INITIAL_ADMIN_FULL_NAME=Responsable Club GI
   ```
2. Exécutez :
   ```bash
   npx tsx --env-file=.env.local scripts/create-first-admin.ts
   ```
3. **Supprimez immédiatement** les variables `INITIAL_ADMIN_*` de `.env.local`.
4. Connectez-vous sur `/admin/login`.

---

## 6. Lancement local & Tests

```bash
# Installation des dépendances
npm install

# Lancement en mode développement
npm run dev

# Vérification TypeScript stricte
npm run typecheck

# Exécution de la suite de tests automatisés
npm test

# Build de production
npm run build
npm start
```

---

## 7. Format CSV attendu & Procédure d'importation officielle

L'importateur (`/admin/import`) **ne fige pas un format rigide** : il détecte automatiquement l'encodage (**UTF-8**, **UTF-8 BOM**, **Windows-1252 / Excel**) ainsi que le séparateur (`,` ou `;` ou tabulation) et vous permet de faire correspondre librement chaque colonne du fichier officiel aux champs PostgreSQL.

### Champs reconnus lors du mappage

| Champ système | Obligatoire | Exemples de valeurs | Notes |
| --- | --- | --- | --- |
| `full_name` | Oui | `Kamga Clarisse` | Nom complet de l'étudiant |
| `phone` | Oui | `+237 690 12 34 56`, `237690123456`, `690123456` | Normalisé automatiquement en `+237XXXXXXXXX` |
| `filiere` | Oui | `GL`, `ASR`, `GRT`, `DS`, `IA` | Filière / spécialité |
| `niveau` | Oui | `Niveau 1`, `Niveau 2`, `Licence` | Niveau académique |
| `role` | Oui (ou rôle par défaut) | `PARRAIN`, `FILLEUL`, `Marraine`, `Mentor` | Peut aussi être défini globalement si le CSV ne contient qu'un rôle |
| `langue` | Facultatif | `FR`, `EN` | Par défaut `FR` |
| `sexe` | Facultatif | `M`, `F` | Utilisé sur l'attestation (`Parrain` vs `Marraine Académique`) |
| `formation` | Facultatif | `FI1`, `FI2`, `FA` | Affiché sur l'attestation s'il est renseigné |
| `salle` | Facultatif | `Amphi B`, `B12` | Affiché sur l'attestation s'il est renseigné |
| `external_ref` | Facultatif | Matricule ou ID officiel | Permet de relier de manière fiable filleuls et parrains |
| `parrain_ref` | Facultatif | Matricule (`external_ref`) ou téléphone exact du parrain | **Aucune association par similarité de nom n'est jamais effectuée.** |

### Étapes d'importation le jour de réception du CSV officiel

1. Connectez-vous à `/admin/login` puis ouvrez **Importation CSV** (`/admin/import`).
2. Sélectionnez le fichier officiel `.csv` : les colonnes, l'encodage et le séparateur sont détectés automatiquement.
3. Vérifiez et ajustez la correspondance des colonnes.
4. Cliquez sur **« Analyser et prévisualiser (sans enregistrer) »** : le système contrôle chaque ligne, détecte les numéros invalides, les doublons internes et les enregistrements déjà existants en base sans rien écrire.
5. Vérifiez le rapport d'anomalies et la table de prévisualisation.
6. Choisissez explicitement si vous autorisez la mise à jour des participants existants ou le remplacement des attributions existantes (désactivés par défaut pour protéger toute modification manuelle).
7. Cliquez sur **« Confirmer l'importation en base »** et consultez le résumé final ainsi que le journal dans **Historique** (`/admin/historique`).

---

## 8. Déploiement en production (Vercel recommandé)

1. Poussez le dépôt sur GitHub/GitLab (vérifiez que `.env.local` est ignoré par `.gitignore`).
2. Importez le projet sur Vercel (framework détecté : Next.js).
3. Renseignez les variables d'environnement de production :
   - `NEXT_PUBLIC_SUPABASE_URL`
   - `NEXT_PUBLIC_SUPABASE_ANON_KEY`
   - `SUPABASE_SERVICE_ROLE_KEY`
   - `ATTESTATION_SIGNING_SECRET`
   - `NEXT_PUBLIC_APP_URL=https://votre-domaine.cm`
4. Déployez puis vérifiez l'accès public (`/`, `/recherche`, `/attestation`) et l'accès protégé (`/admin/login`).

### Ouverture programmée

Jusqu'au **15 décembre 2026 à 00:00, heure de Douala (UTC+1)**, les pages et les API sont bloquées côté serveur ; seule la page de compte à rebours est affichée. À l'heure prévue, le site s'ouvre automatiquement sans nouvelle commande de déploiement. Vérifiez que l'horloge du serveur est synchronisée (NTP) et déployez l'application avant l'échéance.

Le contrôle est effectué côté serveur : il ne dépend ni du navigateur ni de son horloge. Avant l'ouverture, les requêtes de pages sont redirigées, les API et les requêtes d'écriture sont refusées, et les réponses ne sont pas mises en cache. En production, gardez le serveur Next.js derrière le reverse proxy et bloquez l'accès public direct à son port ; seules les ressources statiques non sensibles restent servies directement.

Sur un serveur Linux déjà configuré avec Node.js, npm, Git et PM2, depuis le dossier du projet :

```bash
git pull origin main
npm ci
npm run typecheck
npm test
npm run build
pm2 restart parrainage-iut --update-env || pm2 start npm --name parrainage-iut -- start
pm2 save
```

Configurez les variables de production dans l'environnement du serveur (notamment les variables Supabase et `NEXT_PUBLIC_APP_URL`) avant le build. Le reverse proxy HTTPS existant doit transmettre le trafic vers le port utilisé par Next.js (par défaut `3000`).

---

## 9. Cartographie des routes

### Portail Public
- `/` — Accueil immersif institutionnel
- `/recherche` — Choix du parcours (Filleul / Parrain)
- `/recherche/filleul` — Recherche d'un filleul (nom ou téléphone)
- `/recherche/parrain` — Recherche d'un parrain (nom ou téléphone)
- `/filleul/[identifiant]` — Fiche filleul sécurisée par jeton signé + téléchargement attestation PDF
- `/parrain/[identifiant]` — Fiche parrain sécurisée par jeton signé + liste des filleuls (sans bouton attestation)
- `/attestation` — Vérification d'identité et téléchargement sécurisé d'attestation PDF
- `/a-propos` — Présentation du programme et engagements de confidentialité

### Administration (Authentification obligatoire)
- `/admin/login` — Connexion administrateur
- `/admin/dashboard` — Tableau de bord KPIs temps réel & dernières opérations
- `/admin/participants` — Liste filtrable, triable, paginée, création & export CSV
- `/admin/participants/[id]` — Fiche détaillée et édition complète d'un participant
- `/admin/attributions` — Gestion complète, réattribution transactionnelle, retrait et attribution multiple
- `/admin/import` — Importateur CSV avec prévisualisation, validation et historique
- `/admin/attestations` — Vérification et téléchargement administrateur des attestations PDF
- `/admin/historique` — Journal d'audit complet (avant / après)
- `/admin/parametres` — Configuration institutionnelle modifiable sans toucher au code
