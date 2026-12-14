# Installation et configuration de GOWA (Passerelle WhatsApp)

Ce document décrit l'installation de **GOWA** (`aldinokemal/go-whatsapp-web-multidevice`) sur le serveur de production et la connexion du numéro WhatsApp existant de la plateforme.

## 1. Déploiement Docker de GOWA sur le serveur

Créez un répertoire privé dédié à GOWA sur le serveur et un fichier `docker-compose.yml` :

```yaml
services:
  gowa:
    image: aldinokemal2104/go-whatsapp-web-multidevice:latest
    container_name: gowa-parrainage
    restart: unless-stopped
    ports:
      - "127.0.0.1:3030:3000"
    environment:
      - APP_PORT=3000
      - APP_BASIC_AUTH=UTILISATEUR:GOWA_MOT_DE_PASSE
      - WHATSAPP_WEBHOOK=https://VOTRE_DOMAINE_EXTERNE/api/whatsapp/webhook
      - WHATSAPP_WEBHOOK_SECRET=VOTRE_SECRET_HEX_64_CARACTERES
      - WHATSAPP_AUTO_MARK_READ=false
    volumes:
      - ./storages:/app/storages
```

Démarrez GOWA :

```bash
cd /CHEMIN/PRIVE/GOWA && docker compose up -d
```

## 2. Variables d'environnement de la plateforme Next.js

Ajoutez dans le fichier `.env.local` de l'application sur le serveur (ne jamais commiter dans Git) :

```env
GOWA_BASE_URL=http://127.0.0.1:3030
GOWA_USERNAME=VOTRE_UTILISATEUR_GOWA
GOWA_PASSWORD=MOT_DE_PASSE_FORT
GOWA_DEVICE_ID=iut-gi-parrainage
GOWA_WEBHOOK_SECRET=VOTRE_SECRET_HEX_64_CARACTERES
WHATSAPP_BOT_NUMBER=NUMERO_EN_FORMAT_INTERNATIONAL
WHATSAPP_WORKER_CRON_SECRET=AUTRE_SECRET_HEX_64_CARACTERES
```

Puis redémarrez l'application : `pm2 restart parrainage-iut --update-env`.

## 3. Connexion du numéro WhatsApp existant

1. Ouvrez un tunnel SSH sécurisé vers l'interface GOWA :
   ```bash
   ssh -L 3030:127.0.0.1:3030 root@ADRESSE_DU_SERVEUR
   ```
2. Ouvrez `http://localhost:3030` dans votre navigateur et connectez-vous avec `APP_BASIC_AUTH`.
3. Créez/sélectionnez le device `iut-gi-parrainage` puis scannez le **QR Code** depuis WhatsApp sur votre téléphone (*Appareils connectés → Connecter un appareil*).
4. Dans le panel admin (`/admin/whatsapp` → onglet **Diagnostic GOWA**), cliquez sur **Tester la connexion**, enregistrez votre numéro de test, puis testez l'envoi texte et bouton natif (`cta_url`).

## 4. Planification du worker de file d'attente (cron serveur)

Pour exécuter automatiquement les campagnes programmées chaque minute :

```bash
* * * * * curl -s -X POST https://VOTRE_DOMAINE_EXTERNE/api/whatsapp/worker -H "Authorization: Bearer AUTRE_SECRET_HEX_64_CARACTERES" >/dev/null 2>&1
```
