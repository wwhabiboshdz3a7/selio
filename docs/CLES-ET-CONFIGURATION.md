# Selio — clés et configuration

_Version du 8 novembre 2026_

## En bref

- **Démo sur Netlify : aucune clé.** Glissez le dossier de l'archive `livraison/selio-demo-netlify.zip` sur https://app.netlify.com/drop.
- **Mode connecté** (vrais comptes, base de données) : un serveur Linux (API + worker), PostgreSQL 16 et Redis, avec les clés des sections 2 et 3.
- **Votre IA** : la machine avec Ollama et ses trois modèles — « mon IA perso » (texte), le modèle des photos et le modèle des prix (section 4).
- **Selio Studio** : aucune clé ; l'OCR d'essai des étiquettes est facultatif (section 4) et les photos portées restent sans fournisseur tant qu'Ibrahim n'a pas choisi (section 13).
- **Négociation avancée et migration** : aucune clé (section 14) ; les limites de Vinted restent « à mesurer » tant que la mesure sur un compte de l'équipe n'a pas été faite.
- **Parrainage** : fermé par défaut (`REFERRAL_ENABLED=false`, section 15), à ouvrir sur décision d'Ibrahim.
- **Supervision** : alertes sur le téléphone des opérateurs quand l'API ou l'IA ne répondent plus (section 16), avec les clés VAPID de la section 11.
- **Extension sur le Chrome Web Store** : aucune clé ; deux variables au moment de construire le paquet (section 17). Compte développeur (5 $) à valider par Ibrahim.
- **Publicité (Google Ads, Google Analytics, Meta)** : rien n'est chargé tant qu'aucun identifiant n'est saisi (section 18), et jamais sans l'accord du visiteur.
- Ce dont vous n'avez **pas** besoin : voir la section « Inutile ».
- **Activer une fonction en production, pas à pas** (emails, paiement, parrainage, notifications, opérateurs, offres, photos, sauvegardes, mise à jour, domaine, interrupteurs fermés) : [TUTORIELS.md](TUTORIELS.md).

## 1. Site web sur Netlify (vitrine + application)

À saisir dans Netlify › Site configuration › Environment variables. Ces variables sont PUBLIQUES (embarquées dans le site) : n'y mettez jamais de secret. Pour la démonstration seule, ne mettez rien.

| Variable | Statut | Exemple / format | À quoi elle sert |
|---|---|---|---|
| `VITE_API_BASE_URL` | Facultatif (démo) / Obligatoire (mode connecté) | `URL publique de votre API Selio, ex. https://api.votre-domaine.fr` | Vide = l'application ne propose que la démonstration (aucun serveur nécessaire). |
| `VITE_SHOW_INDICATIVE_PRICING` | Facultatif | `true ou false` | Affiche les tarifs indicatifs sur la vitrine. |
| `VITE_INVOICE_ISSUER_NAME` | Recommandé | `Selio SAS` | Raison sociale imprimée sur les factures (Paramètres › Factures). Vide = « Selio ». |
| `VITE_INVOICE_ISSUER_ADDRESS` | Recommandé | `12 rue … \| 13001 Marseille \| France` | Adresse de l'émetteur, lignes séparées par « \| ». Vide = « Adresse à compléter » sur la facture, avec un avertissement avant impression. |
| `VITE_INVOICE_ISSUER_SIREN` | Recommandé | `123 456 789` | SIREN de l'émetteur. Vide = « à compléter ». |
| `VITE_INVOICE_ISSUER_VAT` | Recommandé | `FR12345678901` | Numéro de TVA intracommunautaire. Vide = « à compléter ». |
| `VITE_INVOICE_ISSUER_EMAIL` | Recommandé | `facturation@votre-domaine.fr` | Contact imprimé sur les factures. Vide = « à compléter ». |

## 2. Base de données et cache (serveur métier)

À placer dans le fichier .env du serveur (jamais dans Git ni dans Netlify). Avec deploy/docker-compose.prod.yml, PostgreSQL et Redis sont lancés pour vous : il suffit de choisir les deux mots de passe.

| Variable | Statut | Exemple / format | À quoi elle sert |
|---|---|---|---|
| `POSTGRES_PASSWORD` | Obligatoire | `mot de passe long (≥ 24 caractères)` | Mot de passe du propriétaire de la base « selio » (utilisé seulement pour les migrations). |
| `APP_DB_PASSWORD` | Obligatoire | `mot de passe long, différent du précédent` | Rôle applicatif « selio_app » (non superutilisateur) : l'isolation par organisation (RLS) s'applique à lui. |
| `DATABASE_URL` | Obligatoire (hors Docker) | `postgres://selio_app:MOT_DE_PASSE@hôte:5432/selio` | Fournie automatiquement par docker-compose. À renseigner si vous utilisez une base PostgreSQL 16 managée. |
| `REDIS_URL` | Recommandé | `redis://hôte:6379` | File de tâches (BullMQ). Sans Redis, les tâches s'exécutent dans l'API (convient pour démarrer). |
| `SECRETS_ENCRYPTION_KEY` | Obligatoire | `32 octets en base64` | Chiffre les secrets de connexion en base. Générer : node -e "console.log(require('crypto').randomBytes(32).toString('base64'))". À sauvegarder à part : sans elle, les secrets chiffrés sont perdus. |

## 3. Serveur API (réseau et sécurité)

Même fichier .env que ci-dessus (API et worker).

| Variable | Statut | Exemple / format | À quoi elle sert |
|---|---|---|---|
| `PUBLIC_WEB_URL` | Obligatoire | `https://votre-site.netlify.app` | Adresse du site web (retours de paiement, liens). |
| `CORS_ORIGINS` | Obligatoire | `https://votre-site.netlify.app` | Origines autorisées à appeler l'API avec cookies (plusieurs : séparées par des virgules). |
| `ADMIN_WEB_URL` | Facultatif | `https://seliovprod-admin.netlify.app` | Adresse du site Selio Admin séparé ; son origine rejoint `CORS_ORIGINS`. Inutile derrière le relais `/api/*` de Netlify (même origine), utile pour les appels directs (TUTORIELS.md §21). |
| `COOKIE_SECURE` | Obligatoire | `true` | Obligatoire en production (HTTPS). Le serveur refuse de démarrer sinon. |
| `TRUST_PROXY` | Recommandé | `true` | Derrière Caddy/Nginx, pour lire la vraie adresse IP (limites de débit, audit). |
| `NODE_ENV` | Obligatoire | `production` | Active les garde-fous de production (pas d'IA simulée, cookies sécurisés). |
| `OPERATOR_EMAILS` | Recommandé | `vous@domaine.fr` | Opérateurs **techniques** de Selio Admin (`/admin`) : tout (santé, supervision, IA, modèle de prix, références de tailles, interrupteurs). Relu à chaque requête : un compte déjà créé devient opérateur sans réinscription. |
| `OPERATOR_BUSINESS_EMAILS` | Facultatif | `associe@domaine.fr` | Opérateurs **business** de Selio Admin : tableau de croissance, comptes (qualification, accès offert, prolongation d'essai, notes), offres commerciales, usage de Track par client. Pas d'accès aux pages techniques (refus 403). |
| `PORT / HOST / LOG_LEVEL` | Facultatif | `8787 / 0.0.0.0 / info` | Valeurs par défaut adaptées. |

## 4. IA : mon IA perso et les deux modèles qui l'épaulent (annonces, réponses, prix)

Le navigateur n'appelle jamais l'IA : seuls l'API et le worker parlent au serveur Ollama, idéalement par réseau privé (VPN). Sans ces variables, l'IA reste simulée (démo uniquement). Trois modèles, tous sur la machine : le détail et les commandes d'installation sont dans docs/OLLAMA-SETUP.md.

| Variable | Statut | Exemple / format | À quoi elle sert |
|---|---|---|---|
| `AI_PROVIDER` | Obligatoire | `ollama` | « mock » (simulateur) est interdit en production. |
| `OLLAMA_BASE_URL` | Obligatoire | `http://10.0.0.5:11434` | Adresse (privée) du PC qui fait tourner Ollama. |
| `OLLAMA_MODEL` | Obligatoire | `nom donné à part par Ibrahim` | « Mon IA perso », la voix : réponses aux acheteurs, annonces, aide. La valeur de démarrage (qwen2.5:7b-instruct) est à remplacer par le modèle choisi. Installer : ollama pull <nom> |
| `OLLAMA_VISION_MODEL` | Recommandé | `qwen3-vl:8b` (défaut si absent) | Modèle 1, les photos : Studio lit réellement les photos, lecture des étiquettes, contrôle des photos. Laissé vide, l'annonce est rédigée à partir des indications seulement (signalé à l'écran). Installer : ollama pull qwen3-vl:8b |
| `OLLAMA_EMBED_MODEL` | Recommandé | `qwen3-embedding:0.6b` (défaut si absent) | NOUVEAU — modèle 2, les prix : vecteurs pour retrouver les ventes comparables et estimer un prix. Laissé vide, les embeddings sont désactivés (erreur explicite). Installer : ollama pull qwen3-embedding:0.6b |
| `OLLAMA_OCR_MODEL` | Facultatif | `vide` (défaut) ou le nom d'un modèle OCR installé dans Ollama (GLM-OCR, nom exact à vérifier sur la machine) | NOUVEAU — OCR d'essai pour les étiquettes difficiles (Studio). Vide : rien ne change, les étiquettes sont lues par le modèle 1 seul et la santé n'est jamais dégradée. Défini : utilisé seulement en second recours sur l'image de l'étiquette, son texte étant relu par le modèle 1 ; jamais obligatoire. Même valeur côté API et worker. Détails : docs/STUDIO.md §4. |
| `OLLAMA_AUTH_HEADER` | Facultatif | `Bearer xxxxx` | NOUVEAU — en-tête d'autorisation si une passerelle protège Ollama. |
| `AI_HEALTH_TOKEN` | Recommandé | `jeton long (≥ 16 caractères)` | Protège l'URL de supervision /api/ai/health. |
| `ALLOW_AI_FALLBACK` | Obligatoire | `false` | En production, jamais de texte simulé présenté comme venant du modèle. |
| `AI_TIMEOUT_MS, AI_MAX_CONCURRENCY, AI_CONTEXT_LIMIT, AI_MAX_OUTPUT_TOKENS, AI_QUEUE_MAX_PENDING, AI_CIRCUIT_FAILURES, AI_CIRCUIT_COOLDOWN_MS` | Facultatif | `45000, 2, 8192, 700, 100, 3, 60000` | Réglages de performance : valeurs par défaut prudentes, à ajuster après « pnpm ai:bench » sur la machine (AI_MAX_CONCURRENCY aligné sur OLLAMA_NUM_PARALLEL). |

## 5 bis. Paiement des abonnements par Stripe

Stripe passe avant Revolut en `PAYMENT_MODE=auto` dès que `STRIPE_SECRET_KEY` est renseignée ; `PAYMENT_MODE=stripe` le force. Page de paiement hébergée par Stripe (redirection), moyen de paiement enregistré pour les renouvellements, webhooks signés. **Aucune donnée de carte ne transite par Selio.** Pas à pas : [TUTORIELS.md §23](TUTORIELS.md#23-brancher-stripe).

| Variable | Statut | Exemple / format | À quoi elle sert |
|---|---|---|---|
| `STRIPE_SECRET_KEY` | Facultatif (vide = pas de Stripe) | `sk_test_…` puis `sk_live_…` | Clé **secrète** (Stripe › Développeurs › Clés API). Dans `deploy/.env` de l'API **et** du worker. Jamais la clé publique `pk_…` (refusée), jamais dans Netlify. |
| `STRIPE_WEBHOOK_SECRET` | Obligatoire avec la clé (API) | `whsec_…` | Secret de signature du point de terminaison `https://<api>/api/billing/webhook/stripe`. Sans lui, les webhooks sont refusés. |
| `STRIPE_LIVE_ALLOWED` | Facultatif | `false` | Garde-fou : une clé `sk_live_…` est **refusée au démarrage** tant que cette variable n'est pas `true`. |
| `STRIPE_RETURN_URL` | Facultatif | `https://selio.fr/app/settings/billing` | Page où Stripe ramène le client ; défaut : `PUBLIC_WEB_URL` + `/app/settings/billing`. |
| `STRIPE_API_VERSION` | Facultatif | `2024-06-20` | En-tête `Stripe-Version` envoyé à chaque appel. |

Moyens de paiement proposés (carte avec Apple Pay et Google Pay, Link, PayPal, prélèvement SEPA) : **Selio Admin › Moyens de paiement**, après les avoir activés dans le tableau de bord Stripe.

## 5. Paiement des abonnements (Revolut Merchant API)

Uniquement si vous facturez des abonnements. Le paiement passe par **Revolut Business** (compte marchand) : formulaire Revolut Checkout dans l'application (carte, Apple Pay, Google Pay, Revolut Pay), carte enregistrée « pour le marchand », débits de renouvellement par l'API depuis le worker, webhooks signés. **Aucun numéro de carte ne transite par Selio.** Sans `REVOLUT_SECRET_KEY`, le paiement est **simulé** (voir plus bas) : l'offre se choisit sans carte, rien n'est débité, les essais finissent « en attente du paiement ». Commencez toujours par le **bac à sable** (`REVOLUT_MODE=sandbox`, hôte `https://sandbox-merchant.revolut.com`).

| Variable | Statut | Exemple / format | À quoi elle sert |
|---|---|---|---|
| `PAYMENT_MODE` | Facultatif | `auto` (défaut), `simulated` ou `revolut` | `auto` : Revolut quand `REVOLUT_SECRET_KEY` est renseignée, sinon **paiement simulé**. `simulated` : simulé même avec Revolut (essais sans paiement). `revolut` : Revolut seulement (sans clé, « Le paiement n'est pas configuré »). Même valeur côté API et worker. |
| `REVOLUT_SECRET_KEY` | Facultatif (vide = paiement simulé avec `PAYMENT_MODE=auto`) | `sk_…` | Clé **secrète** de l'API marchand (Revolut Business › Merchant › API). Jamais la clé publique, jamais dans Netlify. Mêmes valeurs côté API et worker. |
| `REVOLUT_WEBHOOK_SECRET` | Obligatoire avec la clé | `wsk_…` | Secret de signature renvoyé par Revolut à la création du webhook (voir la procédure ci-dessous). Sans lui, les webhooks sont refusés et aucun paiement n'est confirmé. API seulement. |
| `REVOLUT_MODE` | Facultatif | `sandbox` (défaut) ou `live` | Bac à sable ou production (`https://merchant.revolut.com`). |
| `REVOLUT_LIVE_ALLOWED` | Facultatif | `false` | Garde-fou : `REVOLUT_MODE=live` est **refusé au démarrage** tant que cette variable n'est pas explicitement `true`. À passer à `true` seulement après validation complète du parcours en bac à sable. |
| `REVOLUT_API_VERSION` | Facultatif | `2026-08-17` | Valeur de l'en-tête `Revolut-Api-Version` envoyé à chaque appel. |
| `FRANCHISE_TVA` | Facultatif | `false` | `true` si Selio est en franchise en base de TVA (art. 293 B du CGI) : factures à 0 % avec la mention légale ; `false` = TVA 20 %. Même valeur côté API et worker. |

### Paiement simulé en attendant Revolut

Tant que Revolut n'est pas configuré (ou avec `PAYMENT_MODE=simulated`), Paramètres › Abonnement propose « Choisir cette offre » : le client choisit son forfait et sa périodicité (et son code promo, déjà enregistré par `POST /api/billing/offer`), voit un récapitulatif clair (forfait, prix, remise, première échéance, fin de l'essai, `GET /api/billing/checkout/preview`) marqué **« Paiement pas encore activé : aucune carte demandée, rien ne sera débité »**, puis confirme. Ce n'est **pas** un faux formulaire de carte : aucun numéro, aucune date, aucun code n'est demandé. L'offre retenue est enregistrée (`pendingPlan`, `simulated_checkout_at`, migration 0023), l'essai de 14 jours court (ou démarre s'il n'a jamais eu lieu), aucune commande n'est créée.

À la fin de l'essai, le worker ne débite rien : le compte passe en accès de base **« essai terminé, en attente du paiement »** (`awaiting_payment_since`), l'offre retenue est gardée, les titulaires reçoivent un email, et Selio Admin › Comptes affiche « En attente du paiement » : l'opérateur peut **prolonger l'essai** ou **offrir l'accès**. Une nouvelle confirmation par le client ne relance pas d'essai (refus clair). Quand Revolut sera configuré (`PAYMENT_MODE=auto` + clé), le parcours réel reprend sans migration manuelle : une organisation encore en essai voit « Enregistrez votre carte » avant la fin de son essai. `GET /api/capabilities` (public, sans secret) dit à l'application si le paiement est réel ou simulé.

### Ouvrir le compte et brancher les webhooks, pas à pas

1. **Compte Revolut Business**, puis activer **Merchant** (compte marchand) dans l'application Revolut Business : c'est lui qui fournit les clés d'API, le bac à sable et le tableau de bord des paiements. Frais indicatifs : 1 % + 0,20 € par carte européenne, argent réglé sous 24 h sur le compte marchand ; ces frais restent à la charge de Selio et ne sont jamais refacturés au client.
2. **Bac à sable d'abord** : dans Merchant › API, créer les clés du bac à sable. Renseigner `REVOLUT_SECRET_KEY` (clé `sk_…` du bac à sable), `REVOLUT_MODE=sandbox`, `REVOLUT_LIVE_ALLOWED=false` dans le `.env` de l'API et du worker, puis redémarrer : le journal affiche « Paiement Revolut en mode bac à sable ».
3. **Créer le webhook par l'API** (une fois par environnement), depuis une machine qui a la clé, jamais depuis le navigateur. L'URL est celle de votre API publique (HTTPS) suivie de `/api/billing/webhook/revolut` :

   ```bash
   curl -X POST https://sandbox-merchant.revolut.com/api/1.0/webhooks \
     -H "Authorization: Bearer $REVOLUT_SECRET_KEY" \
     -H "Revolut-Api-Version: 2026-08-17" \
     -H "Content-Type: application/json" \
     -d '{"url":"https://api.votre-domaine.fr/api/billing/webhook/revolut","events":["ORDER_COMPLETED","ORDER_AUTHORISED","ORDER_PAYMENT_DECLINED","ORDER_PAYMENT_FAILED","ORDER_CANCELLED"]}'
   ```

   La réponse contient `signing_secret` (`wsk_…`) : il n'est montré qu'une fois. Le copier dans `REVOLUT_WEBHOOK_SECRET` (API) et redémarrer. Chaque livraison est vérifiée (HMAC-SHA256 de `v1.<horodatage>.<corps>`, tolérance de 5 minutes, plusieurs signatures acceptées pendant une rotation) et traitée une seule fois (idempotence par commande et événement).
4. **Tester le parcours complet en bac à sable** avec les cartes de test Revolut : enregistrement de la carte pendant l'essai (autorisation de **1 €** seulement, jamais le prix de l'offre, annulée aussitôt ; la banque peut afficher la réservation quelques heures), paiement hors essai, facture `SEL-AAAA-000001` dans Paramètres › Factures, refus de carte (relances J+1, J+3, J+7 après l'échéance avec email), « Changer de carte » (même autorisation de 1 €, puis débit en retard retenté dans l'heure), résiliation et reprise. Une autorisation de vérification encaissée par erreur (clic « Capture » dans Revolut Business) n'active rien et n'émet aucune facture : elle est journalisée (`billing.unexpected_capture`) pour remboursement manuel depuis Revolut Business.
5. **Production** : créer les clés live et un second webhook (même commande, hôte `https://merchant.revolut.com`, URL de production), renseigner `REVOLUT_SECRET_KEY` (live) et le nouveau `REVOLUT_WEBHOOK_SECRET`, puis `REVOLUT_MODE=live` **et** `REVOLUT_LIVE_ALLOWED=true`. Sans les deux, l'API refuse de démarrer.
6. **Site (Netlify)** : rien de secret à saisir. La politique de sécurité du site (`netlify.toml`, `deploy/netlify/_headers`) autorise déjà le script et les iframes du formulaire Revolut (`https://merchant.revolut.com` et `https://sandbox-merchant.revolut.com`). Renseigner les mentions des factures `VITE_INVOICE_ISSUER_*` (section 1) avant la première facture réelle.

## 6. Worker (tâches planifiées)

Mêmes variables base / Redis / chiffrement / IA que l'API. Les cadences ont des valeurs par défaut.

| Variable | Statut | Exemple / format | À quoi elle sert |
|---|---|---|---|
| `CRON_AUTOMATION_TICK, CRON_JOBS_PROCESS, CRON_CONNECTOR_SYNC, CRON_RETENTION` | Facultatif | `*/5 * * * *, * * * * *, */15 * * * *, 0 3 * * *` | Expressions cron (UTC) : automatisations, file, synchronisation, rétention. L'ancien `CRON_RADAR` (passage horaire) est remplacé par `RADAR_TICK_EVERY_MS` (section 11). |
| `CRON_BILLING_RENEW` | Facultatif | `0 * * * *` | Échéances d'abonnement, **toutes les heures** : fins d'essai (débit de l'offre retenue, ou accès de base sans carte, après relecture des cartes enregistrées chez Revolut), renouvellements à l'initiative du marchand, relances J+1 / J+3 / J+7 après un échec (calculées à l'heure de l'échéance : un passage horaire les tient le jour annoncé par email ; un passage quotidien les décalerait d'un jour), annulation des autorisations de vérification restées posées. Idempotent : rien n'est tenté hors échéance. Le worker a besoin de `REVOLUT_SECRET_KEY`, `REVOLUT_MODE`, `FRANCHISE_TVA`, `PUBLIC_WEB_URL` et des variables d'email (section 7) ; pas du secret de webhook. |

## 7. Emails transactionnels (invitations, mot de passe oublié, échec de paiement, alertes)

Même fichier .env que l'API. Sans rien, le fournisseur « noop » journalise chaque envoi (adresse masquée `i***@domaine`, jamais le contenu) et n'expédie rien : c'est le réglage de la démo et des tests. En production, « noop » est accepté mais signalé par un avertissement au démarrage : **le service d'email est à choisir avec Ibrahim** avant d'activer `smtp`. Les liens des emails pointent vers `PUBLIC_WEB_URL` (`/invitation?token=…`, `/mot-de-passe?token=…`) ; les jetons servent une fois (invitation : 7 jours, mot de passe : 1 heure) et seule leur empreinte est stockée.

| Variable | Statut | Exemple / format | À quoi elle sert |
|---|---|---|---|
| `EMAIL_PROVIDER` | Facultatif | `noop` (défaut) ou `smtp` | `noop` : journalisation seule. `smtp` : envoi réel par le serveur de `SMTP_URL`. |
| `SMTP_URL` | Obligatoire avec `smtp` | `smtp://utilisateur:motdepasse@smtp.exemple.fr:587` ou `smtps://…:465` | Serveur d'envoi (STARTTLS sur 587, TLS direct sur 465). Contient le mot de passe : jamais dans Git ni dans les journaux. |
| `EMAIL_FROM` | Recommandé | `Selio <no-reply@votre-domaine.fr>` | Expéditeur affiché. Le domaine doit être autorisé par votre service d'email (SPF / DKIM), sinon les messages partent en indésirables. |

## 8. Stockage des photos (S3 compatible, MinIO sur la machine)

Les photos ne transitent jamais par l'API : le navigateur reçoit des URLs signées (envoi et lecture, courte durée) vers un stockage compatible S3 hébergé sur notre machine — les données restent en France. En local, `docker compose up -d minio` démarre MinIO avec le bucket `selio-photos`. Sans `STORAGE_ENDPOINT`, le stockage est désactivé (les routes `/api/uploads` répondent 503, signalé au démarrage). Détails et sécurité : docs/STOCKAGE.md.

| Variable | Statut | Exemple / format | À quoi elle sert |
|---|---|---|---|
| `STORAGE_ENDPOINT` | Facultatif (vide = désactivé) | `http://127.0.0.1:9000` en local, `https://photos.votre-domaine.fr` en production | Adresse du service S3. Elle figure dans les URLs signées : le navigateur doit pouvoir la joindre (Caddy devant MinIO, CORS pour l'origine du site). |
| `STORAGE_BUCKET` | Obligatoire si endpoint | `selio-photos` | Un seul bucket ; isolation par préfixe `org/<organisation>/`. |
| `STORAGE_ACCESS_KEY / STORAGE_SECRET_KEY` | Obligatoires si endpoint | `identifiant / secret MinIO` | Compte dédié limité au bucket (pas le compte racine). Le secret ne sert qu'à signer côté API. |
| `STORAGE_REGION` | Facultatif | `fr-mrs-1` | Région signée (MinIO accepte n'importe quelle valeur). |
| `STORAGE_FORCE_PATH_STYLE` | Facultatif | `true` | `true` pour MinIO (`endpoint/bucket/clé`) ; `false` pour un S3 « virtual-hosted ». |
| `STORAGE_PRESIGN_TTL_SECONDS` | Facultatif | `900` | Durée de vie des URLs signées (60 s à 7 jours ; viser court). |

## 9. Selio Cloud (navigateur sur la machine, quand l'ordinateur du client est éteint)

**Désactivé par défaut**. Avis de l'avocat favorable (26 novembre 2026, docs/DECISIONS.md D62) : ouverture progressive par `deploy/.env`, d'abord sur un compte de test de l'équipe (docs/TUTORIELS.md §17). Aucune de ces variables n'est un secret. Le Cloud ne demande **aucun mot de passe Vinted** : le client se connecte lui-même dans une fenêtre sécurisée, et seule la session du compte est gardée, chiffrée avec `SECRETS_ENCRYPTION_KEY` (section 2). Fonctionnement, règles et capacité : docs/CLOUD.md.

| Variable | Où | Statut | Exemple / format | À quoi elle sert |
|---|---|---|---|---|
| `CLOUD_ENABLED` | API et worker | Facultatif | `false` (défaut) | `true` ouvre la fenêtre de connexion (API, exige `REDIS_URL`) et les actions (worker, exige aussi `CLOUD_CHROMIUM_PATH`). `false` : réglages et journal consultables, rien ne s'exécute. |
| `CLOUD_CHROMIUM_PATH` | Worker | Obligatoire si activé | `/opt/selio/pw-browsers/chromium-<révision>/…/chrome` | Exécutable Chromium installé sur la machine. Le Cloud ne télécharge jamais de navigateur. Vide = Cloud indisponible. |
| `CLOUD_HEADLESS` | Worker | Facultatif | `true` | Navigateur sans fenêtre. |
| `CLOUD_CHROMIUM_SANDBOX` | Worker | Facultatif | `true` | Bac à sable de Chromium. **`false` est refusé en production** (le worker ne démarre pas). Au démarrage, le worker vérifie que Chromium se lance avec son bac à sable ; sinon le Cloud reste désactivé (docs/CLOUD.md §7). `false` seulement sur un poste de développement où le worker tourne en root. |
| `CLOUD_MAX_BROWSERS` | API et worker | Facultatif | `5` | Navigateurs ouverts en même temps (actions et fenêtres de connexion confondues ; les fenêtres de connexion n'en prennent jamais plus que `CLOUD_MAX_BROWSERS - 1`, et 2 au plus par organisation). Valeur prudente : la cible de 50 est une **hypothèse à mesurer** avec `pnpm cloud:bench`. |
| `CLOUD_MAX_ACCOUNTS_PER_ORG` | API et worker | Facultatif | `10` | Comptes Cloud au plus par organisation, jamais au-delà des comptes Vinted de l'offre. |
| `CLOUD_HEAVY_ACTIONS` | API et worker | Facultatif | `false` | Actions lourdes (republier, modifier en masse) sur l'adresse IP partagée. **À décider par Ibrahim** : `false` tant qu'il n'a pas tranché. |
| `CLOUD_PRO_OPTION` | API et worker | Facultatif | `false` | Cloud activable en option avec l'offre Pro (**prix à décider, rien n'est facturé**). `false` : compris dans Agence seulement. |
| `CLOUD_ACTIVE_HOURS` | API et worker | Facultatif | `8-23` | Heures actives « début-fin », dans le fuseau de chaque organisation. Aucune action la nuit. |
| `CLOUD_LOGIN_TIMEOUT_MS` | API et worker | Facultatif | `300000` | Validité de la fenêtre de connexion et de son ticket (5 minutes). |
| `CLOUD_INBOX_SYNC_MINUTES` | API et worker | Facultatif | `10` | Lecture de la messagerie Vinted de chaque compte Cloud actif, toutes les N minutes aux heures actives (5 au moins ; `0` coupe la lecture). Les nouveaux messages déclenchent les réponses et la négociation automatiques (docs/CLOUD.md §1.8, D63). |
| `CLOUD_INBOX_MAX_CONVERSATIONS` | API et worker | Facultatif | `5` | Conversations ouvertes au plus par lecture (non lues d'abord ; statut inconnu : les 3 plus récentes). |
| `CLOUD_ACTION_TIMEOUT_MS` | Worker | Facultatif | `90000` | Durée maximale d'une action, navigateur compris. |
| `CLOUD_PROFILE_DIR` | Worker | Recommandé | `/var/lib/selio-cloud` (tmpfs) | Dossiers de travail temporaires de Chromium (HOME, TMPDIR), un par action ou fenêtre, supprimés à la fin ; les cookies restent en mémoire. **Réservé à un seul worker** : tout `selio-cloud-*` restant est supprimé au démarrage, puis les dossiers abandonnés à chaque passage. Vide = `<dossier temporaire>/selio-cloud`. En mémoire vive conseillé (docs/DEPLOYMENT.md). |
| `CRON_CLOUD` | Worker | Facultatif | `* * * * *` | Passage du planificateur du Cloud (UTC) : une action au plus par compte et par passage. |
| `CLOUD_BENCH_CONTEXTS`, `CLOUD_BENCH_PARALLEL`, `CLOUD_BENCH_HOLD_MS` | `pnpm cloud:bench` | Facultatif | `5`, `1`, `3000` | Banc de capacité : navigateurs à ouvrir, ouvertures simultanées, attente avant la mesure. Pages locales seulement. |

L'état des routes de l'API, des tâches du worker et de l'espace `/cloud` est dans docs/BUILD_STATUS.md.

## 10. Sauvegarde (scripts/sauvegarde)

Fichier à part, **`/etc/selio/backup.env`** (`chmod 600`, propriétaire root), à partir de `scripts/sauvegarde/backup.env.example`. Ce ne sont pas des variables de l'API ni du worker. Procédure complète, bascule sur le portable comprise : docs/SAUVEGARDE.md.

| Variable | Statut | Exemple / format | À quoi elle sert |
|---|---|---|---|
| `BACKUP_PG_DOCKER_CONTAINER` | Une des deux | `deploy-postgres-1` | PostgreSQL dans Docker Compose (port non publié) : nom du conteneur, ses outils sont utilisés. Avec `BACKUP_PG_USER` (`selio`) et `BACKUP_PG_DB` (`selio`). |
| `DATABASE_URL` | Une des deux | `postgres://selio@127.0.0.1:5432/selio` | PostgreSQL installé sur la machine. **Rôle propriétaire** (superutilisateur ou BYPASSRLS), jamais `selio_app`. Mot de passe dans `/root/.pgpass` plutôt que dans l'adresse. |
| `BACKUP_DIR` | Facultatif | `/var/backups/selio` | Dossier local des sauvegardes (0700). |
| `BACKUP_KEEP_DAYS` / `BACKUP_KEEP_MIN` | Facultatif | `30` / `3` | Rotation (locale et hors machine), et nombre minimal de sauvegardes locales gardées. |
| `BACKUP_AGE_RECIPIENT` | Obligatoire (ou la suivante) | `age1…,age1…` (sans espace) | **Clés publiques** age. La clé privée n'est jamais sur la machine (portable de secours, papier). |
| `BACKUP_PASSPHRASE_FILE` | À défaut d'age | `/etc/selio/backup.pass` (0600) | Chiffrement gpg symétrique (AES-256). Plus faible : la phrase est sur la machine. |
| `BACKUP_MINIO_SOURCE` | Recommandé | `selio-minio:selio-photos` | Source rclone des photos (clé MinIO en lecture seule). Vide = photos non sauvegardées, signalé. |
| `BACKUP_RCLONE_REMOTE` | Obligatoire | `selio-hors-machine:selio-sauvegardes` | Copie hors machine, destination à choisir avec Ibrahim. Vide = code de sortie 3. |
| `BACKUP_RCLONE_CONFIG` | Facultatif | `/etc/selio/rclone.conf` (0600) | Configuration rclone (identifiants de MinIO et de la destination : **secrets**). |
| `BACKUP_LOG_FILE` | Facultatif | vide | Journal ; par défaut `backup.log` et `restore-test.log` dans `BACKUP_DIR`. |
| `BACKUP_PG_TIMEOUT_S` | Facultatif | `3600` | Attente maximale d'une réponse de PostgreSQL pendant le comptage des lignes. |
| `RESTORE_DATABASE_URL` | Test de restauration | `postgres://selio@127.0.0.1:55432/postgres` | Connexion d'administration au serveur **de test** (superutilisateur). |
| `RESTORE_DB_NAME` | Facultatif | `selio_restore_test` | Base temporaire ; doit commencer par `selio_restore_test` (garde-fou). |
| `BACKUP_AGE_IDENTITY` | Test de restauration (age) | `~/.config/selio/selio-sauvegarde.key` | Clé **privée** age : sur le portable de secours seulement, jamais sur la machine. |
| `RESTORE_CHECK_PHOTOS` | Facultatif | `true` | Vérifie aussi l'archive des photos. |

## 11. Selio Radar, Radar Auto et notifications de la PWA

Fonctionnement, règles et procédure de test : docs/RADAR.md. **Radar Auto et l'achat réel sont fermés par défaut**. Avis de l'avocat favorable (26 novembre 2026, D62) : ouverture progressive, d'abord en essai à blanc et réservée aux organisations de `RADAR_AUTO_ORG_IDS`, achat réel seulement après test et sur décision d'Ibrahim (docs/TUTORIELS.md §18 et §19). La lecture en direct n'a pas d'interrupteur propre : elle passe par Selio Cloud (section 9). Sans `CLOUD_ENABLED=true` et Chromium, seules les recherches du simulateur sont lues. Ces variables sont lues par l'API et le worker, livrés en parallèle de RADAR.md (état dans docs/BUILD_STATUS.md) ; leurs valeurs factices sont dans `apps/api/.env.example` et `apps/worker/.env.example`.

| Variable | Où | Statut | Exemple / format | À quoi elle sert |
|---|---|---|---|---|
| `VAPID_PUBLIC_KEY` | API et worker | Recommandé (vide = notifications désactivées) | base64 « url », 87 caractères | Clé **publique** des notifications Web Push : le navigateur la reçoit pour s'abonner. Paire à générer **une fois** (commande ci-dessous), mêmes valeurs côté API et worker. Vide : les alertes Radar restent en file et expirent après 12 h ; signalé au démarrage. |
| `VAPID_PRIVATE_KEY` | API et worker | Obligatoire avec la clé publique | base64 « url », 43 caractères | Clé **privée** : signe chaque notification. **Secret** : fichier `.env` du serveur seulement, jamais dans Git, Netlify ou le navigateur. Une clé à moitié remplie ou mal formée arrête le démarrage. |
| `VAPID_SUBJECT` | API et worker | Obligatoire avec les clés | `mailto:contact@votre-domaine.fr` | Contact de l'émetteur, exigé par les services de notification (`mailto:` ou URL `https:`). |
| `RADAR_AUTO_ENABLED` | API et worker | Facultatif | `false` (défaut) | Premier verrou de Radar Auto, côté serveur. **Réservé aux comptes de l'équipe pour les tests ; pas activable pour les clients sur l'adresse partagée tant qu'Ibrahim n'a pas tranché.** `false` : aucune organisation ne peut activer Radar Auto, et le passage `radar.auto` du worker n'existe pas. |
| `RADAR_AUTO_ORG_IDS` | API et worker | Obligatoire en production si `RADAR_AUTO_ENABLED=true` | `identifiant1,identifiant2` | Organisations de l'équipe autorisées pour Radar Auto, séparées par des virgules ; toute autre organisation est refusée. En production, `RADAR_AUTO_ENABLED=true` sans elle arrête le démarrage. |
| `RADAR_REAL_PURCHASE` | API et worker | Facultatif | `false` (défaut) | Achat réel (D11). Il faut `RADAR_AUTO_ENABLED=true` **et** `RADAR_REAL_PURCHASE=true` pour que le navigateur clique sur « Payer ». Sinon, l'achat s'arrête avant le bouton de paiement et il est enregistré « simulé ». Sans effet si `RADAR_AUTO_ENABLED=false` (avertissement au démarrage). |
| `CLOUD_3DS_TIMEOUT_MS` | API et worker | Facultatif | `600000` (10 min ; de 60000 à 1800000) | Attente de la validation 3-D Secure par le client, dans l'application de sa banque : le navigateur de l'achat reste ouvert pendant ce temps, et la demande d'achat expire en même temps. Même valeur des deux côtés. Selio ne saisit jamais de code. |
| `RADAR_TICK_EVERY_MS` | Worker | Facultatif | `30000` | Passage de Radar (ms) : lit les recherches dues (60 s en direct, 30 s pour les 3 prioritaires quand Radar Auto est ouvert, 1 h pour le simulateur, multiplié par le facteur de ralentissement). Remplace `CRON_RADAR`. |
| `RADAR_MAX_PAGES_PER_MINUTE_GLOBAL` | Worker | Facultatif | `30` | Pages lues en direct par minute sur toute la machine, toutes organisations confondues. Le plafond par organisation (10 par défaut) est un réglage de l'organisation. |
| `RADAR_PAGE_BUDGET_MS` | Worker | Facultatif | `30000` | Durée maximale d'une lecture de page, navigateur compris (jamais plus que `CLOUD_ACTION_TIMEOUT_MS`). |
| `RADAR_PURCHASE_TIMEOUT_MS` | Worker | Facultatif | `90000` | Durée maximale d'un achat Radar Auto jusqu'au paiement, hors attente 3-D Secure. |
| `RADAR_AUTO_EVERY_MS` | Worker | Facultatif | `30000` | Passage de Radar Auto (ms), seulement si `RADAR_AUTO_ENABLED=true` : un achat par le navigateur au plus par passage. |
| `CRON_ALERTS` | Worker | Facultatif | `* * * * *` | Envoi des alertes en file (notifications), expression cron UTC. |

### Générer les clés VAPID, pas à pas

1. Sur la machine (ou le poste de l'opérateur), **une seule fois** :

   ```bash
   npx web-push generate-vapid-keys
   # ou, avec la version déjà installée dans le dépôt (sans téléchargement) :
   pnpm --filter @selio/worker exec web-push generate-vapid-keys
   ```

2. Copier « Public Key » dans `VAPID_PUBLIC_KEY` et « Private Key » dans `VAPID_PRIVATE_KEY`, dans le `.env` de l'API **et** du worker ; renseigner `VAPID_SUBJECT` avec une vraie adresse de contact. Ne jamais commiter ces valeurs, ne jamais les coller dans une conversation.
3. Redémarrer l'API et le worker : leur journal dit « Notifications Web Push activées ».
4. Dans l'application : Paramètres › Notifications › activer sur le téléphone, puis « notification de test ». Sur iPhone, ajouter d'abord Selio à l'écran d'accueil et l'ouvrir depuis son icône.
5. Ranger les clés avec la copie chiffrée des `.env` (docs/SAUVEGARDE.md §1.1). Ne les changer qu'en cas de fuite : chaque appareil devrait se réabonner.

## 12. Selio Track et estimation des prix

Fonctionnement et règles : [docs/TRACK.md](TRACK.md) et [docs/PRIX.md](PRIX.md). **Track est en statistiques seulement** (aucune annonce republiée, aucune photo ni aucun pseudo gardé), et sa lecture en direct est **fermée par défaut** : le simulateur fournit alors des données marquées « démonstration ». Avis de l'avocat favorable (26 novembre 2026, D62) : `TRACK_LIVE_ENABLED` s'ouvre progressivement dans `deploy/.env` (procédure : TRACK.md §7). Le modèle de prix tourne **sur le processeur**, sans service extérieur ni clé. Ces variables sont lues par l'API et le worker, livrés en parallèle de TRACK.md et PRIX.md (état dans docs/BUILD_STATUS.md) ; leurs valeurs factices sont dans `apps/api/.env.example` et `apps/worker/.env.example`.

| Variable | Où | Statut | Exemple / format | À quoi elle sert |
|---|---|---|---|---|
| `TRACK_LIVE_ENABLED` | API et worker | Facultatif | `false` (défaut) | `false` : Track lit le simulateur (données de démonstration). `true` : pages **publiques** du catalogue lues par le worker avec le lecteur de Selio Cloud (sans session), mêmes créneaux de navigateurs, arrêt au premier CAPTCHA ou blocage, pause de Track, ralentissement, coupe-circuit de la machine ; exige aussi `CLOUD_ENABLED=true` et Chromium dans le worker (section 9). **Ouverture progressive** (Track en pause, puis paliers de pages par minute : TRACK.md §7). Même valeur des deux côtés ; le démarrage le signale. |
| `TRACK_SELLER_ANALYSIS_ENABLED` | API | Facultatif | `false` (défaut) | Analyse d'un vendeur concurrent (Agence), **à valider juridiquement (RGPD)**. `false` : refus avec l'explication. `true` : seul l'écran d'explication existe (rien n'est construit au-delà). |
| `TRACK_READ_INTERVAL_MINUTES` | Worker | Facultatif | `120` (60 à 1440) | Relecture d'une empreinte suivie (2 h), plus un écart de ± 10 min, multipliée par le facteur de ralentissement (×8 au plus). |
| `TRACK_MAX_PAGES_PER_MINUTE` | Worker | Facultatif | `10` (1 à 60) | Pages publiques lues par Track par minute ; elles comptent **aussi** dans `RADAR_MAX_PAGES_PER_MINUTE_GLOBAL` (machine), Radar restant prioritaire. Commencer bas (2) à l'ouverture. |
| `CRON_TRACK` | Worker | Facultatif | `*/15 * * * *` | Passage de Track (UTC) : empreintes dues, une lecture par empreinte quel que soit le nombre de clients qui la suivent. |
| `CRON_PRICING_REFERENCES` | Worker | Facultatif | `30 2 * * *` | Chaque nuit : ventes des organisations **qui l'ont accepté** (Paramètres › IA, désactivé par défaut) ajoutées à la base de références, sans donnée personnelle (ni client, ni titre, ni identifiant, ni photo, dates au jour) ; ventes remboursées, annulées ou supprimées et ventes des organisations sans accord retirées. |
| `PRICING_TRAIN_CRON` | Worker | Facultatif | `0 4 * * 0` | Entraînement hebdomadaire du modèle de prix (dimanche 04:00 UTC) : P25 / P50 / P75 et délai, test sur le dernier mois jamais vu, modèle chargé ensuite par le worker, puis par l'API (rechargement horaire). |
| `PRICING_MIN_REFERENCES` | API et worker | Facultatif | `500` (500 au moins) | **Ventes** réelles (prix final connu ou estimé) nécessaires pour entraîner sur la vraie base ; en dessous, le modèle est entraîné sur les données de démonstration et affiché comme tel (« Données de démonstration »), ou n'existe pas (« Modèle non entraîné »). Même valeur des deux côtés. |
| `DOUBLE_SUBMIT_WINDOW_MS` | API | Facultatif | `4000` (0 à 60 000) | Anti double envoi des actions sensibles (paiement, achat, inscription, création) : durée (ms) pendant laquelle la même requête réussie est refusée comme doublon (409 `duplicate_request`). La même requête reçue pendant le traitement est toujours refusée ; 0 = protection pendant le traitement seulement. Voir docs/ROBUSTESSE.md. |
| `PRICING_TRAIN_MAX_MS` | Worker | Facultatif | `600000` (10 min ; de 10 s à 6 h) | Durée maximale d'un entraînement, qui tourne dans un fil séparé du worker : au-delà, le fil est arrêté (« entraînement interrompu ») et l'ancien modèle reste actif. |

Aucune variable `VITE_` : le site ne parle qu'à l'API. Aucune clé pour l'extension : ses comparables passent par l'API avec le jeton d'extension (section « Réglages faits dans l'application »). L'évaluation d'une base (`pnpm prix:eval`) se lance à la main, sans variable (PRIX.md §11).

## 13. Selio Studio : préparation d'annonce, base des références, photos portées

Fonctionnement et règles : [docs/STUDIO.md](STUDIO.md). **Jamais de mesure inventée** : marque, taille, matière, référence et mesures portent leur provenance ou restent vides avec une question au vendeur ; la précision reste **« à mesurer »** tant que `pnpm studio:eval` n'a pas été lancé sur nos photos (STUDIO.md §6). **Photos portées : aucun modèle ni service choisi** (décision d'Ibrahim) : le fournisseur « noop » refuse proprement chaque demande, quota rendu, rien facturé. Aucune clé propre à Studio ; les photos passent par le stockage de la section 8 et par le modèle 1 de la section 4. Valeurs factices dans `apps/api/.env.example` et `apps/worker/.env.example`.

| Variable | Où | Statut | Exemple / format | À quoi elle sert |
|---|---|---|---|---|
| `WORN_PHOTO_PROVIDER` | API et worker | Facultatif | `noop` (défaut) | Fournisseur des photos portées. `noop` : chaque demande est refusée proprement (« aucun fournisseur configuré : décision à prendre »), la nuit venue. `mock` : fournisseur de test (aucune image produite), **refusé en production**. Même valeur des deux côtés. |
| `WORN_NIGHT_WINDOW` | API et worker | Facultatif | `22-6` (défaut ; `22:00-06:00` ou `22h-6h` acceptés) | File de nuit : les demandes sont traitées par le worker entre ces heures locales seulement, pour laisser la carte graphique aux annonces le jour. L'écran affiche le prochain créneau. |
| `WORN_NIGHT_TIMEZONE` | API et worker | Facultatif | `Europe/Paris` (défaut) | Fuseau de la fenêtre de nuit (heure d'été comprise). |
| `WORN_OVERAGE_ENABLED` | API et worker | Facultatif | `false` (défaut) | `false` : au-delà du quota du plan (10 photos en Pro, 30 en Agence), refus 402. `true` : une photo de plus avec l'**accord explicite** du client pour chaque photo, facturée au renouvellement comme ligne de dépassement de la facture Revolut. **À laisser à `false` tant qu'Ibrahim n'a pas fixé le prix.** |
| `WORN_OVERAGE_CENTS` | API et worker | Facultatif | `25` (défaut = 0,25 €, 500 au plus) | Prix d'une photo au-delà du quota, en centimes : **PROPOSITION**, à confirmer. (L'ancien nom `WORN_OVERAGE_UNIT_CENTS` est encore lu si celui-ci est absent.) |
| `CRON_STUDIO_WORN` | Worker | Facultatif | `*/10 * * * *` | Passage de la tâche « studio.worn » : demandes dont l'heure est venue, **dans la fenêtre de nuit seulement** ; hors fenêtre, seules les demandes interrompues sont closes. La rétention quotidienne (`CRON_RETENTION`) supprime les brouillons de préparation de plus de 30 jours. |

Protocole de validation (`pnpm studio:eval`, à la main, sur la machine) : en mode direct, les variables de la section 4 (`AI_PROVIDER=ollama`, `OLLAMA_BASE_URL`, `OLLAMA_VISION_MODEL`, `OLLAMA_OCR_MODEL`) ; en mode `--mode api`, `STUDIO_EVAL_API_URL` (défaut `http://127.0.0.1:8787`), `STUDIO_EVAL_EMAIL` et `STUDIO_EVAL_PASSWORD` (compte de l'équipe sur une organisation de test ; variables d'environnement, jamais en argument). Les rapports vont dans `scripts/studio-eval/rapports/` (ignoré par Git) ; aucune photo n'entre dans le dépôt.

## 14. Négociation avancée, migration depuis un autre outil, fonctions de vente

Fonctionnement et règles : [docs/NEGOCIATION.md](NEGOCIATION.md), [docs/MESURES-VINTED.md](MESURES-VINTED.md) et [docs/MIGRATION.md](MIGRATION.md). **Aucune variable d'environnement, aucune clé, aucun service extérieur** : lots, relance après 24 h, situations par mots-clés, limites de Vinted, migration, marge de bout en bout, contrôle des photos, lots intelligents et seuils de déclaration se règlent **dans l'application** (section suivante) et tournent sur l'API, le worker et mon IA perso déjà configurés (section 4 ; les captures d'une migration exigent le modèle 1, `OLLAMA_VISION_MODEL`). La relance automatique de l'offre Agence passe par Selio Cloud (section 9) : sans Cloud actif, elle reste un brouillon à valider. La purge du texte collé et des fichiers de migration (7 jours) suit `CRON_RETENTION` (section 6). Seuls les tests utilisent des variables propres (`TEST_CORE_NEGOTIATION_DATABASE_URL[_APP]`, `TEST_WORKER_NEGOTIATION_DATABASE_URL[_APP]`, bases dédiées par défaut) ; rien à renseigner en production.

**Limites de Vinted : rien à régler, tout à mesurer.** Les valeurs par défaut (3 contre-offres par conversation, offre de 48 h, 60 s entre deux messages) sont **prudentes et non vérifiées**. Les remplacer seulement par une mesure faite selon MESURES-VINTED.md, enregistrée dans l'application (jamais en variable, jamais en dur).

## 15. Parrainage (« un mois offert aux deux »)

| Variable | Statut | Exemple / format | À quoi elle sert |
|---|---|---|---|
| `REFERRAL_ENABLED` | Facultatif (API ; **et worker**, voir ci-dessous) | `false` (défaut) ou `true` | Seul `true` ouvre le parrainage. Fermé : ni code, ni page (Paramètres › Parrainage masqué), ni lien ; les routes `/api/referral*` répondent 404 ; un code saisi à l'inscription est ignoré avec un message, **l'inscription n'est jamais bloquée**. Ouvert : un code par organisation (titulaire et administrateurs), un mois offert à la filleule et à la marraine **après le premier paiement réellement encaissé** (la vérification de carte de l'essai ne compte pas), consommé au renouvellement suivant (facture à 0 € « Mois offert — parrainage »). |

À décider par Ibrahim avant d'ouvrir : l'activation elle-même, le sort d'un mois offert quand l'essai se termine sans carte (aujourd'hui : le crédit est gardé pour plus tard), et le texte définitif des conditions du parrainage (après l'avocat). **Point ouvert :** le premier paiement d'une fin d'essai est encaissé par le worker (`billing.renew`) ; le worker doit donc lire `REFERRAL_ENABLED` lui aussi (`referralConfigFromEnv`), sinon le parrainage ne se qualifie pas dans ce cas. Règles anti-abus : docs/SECURITY.md.

## 16. Supervision (alertes sur le téléphone)

Variables du **worker** ; détail du fonctionnement : [docs/SUPERVISION.md](SUPERVISION.md).

| Variable | Statut | Exemple / format | À quoi elle sert |
|---|---|---|---|
| `OPERATOR_EMAILS` | Recommandé | `vous@domaine.fr` | Mêmes adresses que l'API : destinataires des alertes (Web Push sur leurs appareils, et email). Vide : les pannes sont enregistrées, personne n'est prévenu. Les alertes techniques ne partent qu'aux opérateurs techniques : `OPERATOR_BUSINESS_EMAILS` n'est pas lu par le worker. |
| `PUBLIC_API_URL` | Recommandé | `https://api.votre-domaine.fr` (défaut `http://127.0.0.1:8787`) | Base des cibles par défaut : `/api/health` et `/api/ai/health`. |
| `AI_HEALTH_TOKEN` | Recommandé | même valeur que l'API | Joint seulement aux adresses `/api/ai/health` de `PUBLIC_API_URL`. Absent : l'IA n'est pas contrôlée. |
| `CRON_SUPERVISION` | Facultatif | `* * * * *` | Cadence des vérifications. |
| `SUPERVISION_TARGETS` | Facultatif | `[{"name":"api","url":"https://…/api/health"}]` | Cibles explicites (20 au plus, noms uniques, aucun en-tête) ; vide = cibles par défaut. |
| `SUPERVISION_FAILURES_BEFORE_ALERT` | Facultatif | `3` | Échecs consécutifs avant l'alerte (1 à 60). |
| `SUPERVISION_REMINDER_MINUTES` | Facultatif | `60` | Rappel tant que la panne dure (5 à 1 440). |
| `SUPERVISION_TIMEOUT_MS` | Facultatif | `10000` | Délai d'une vérification (1 000 à 60 000). |
| `SUPERVISION_HEARTBEAT_URL` | Facultatif (désactivé) | `https://…` | Option externe : battement envoyé quand toutes les cibles répondent ; le service externe alerte quand il cesse. Service gratuit à choisir avec Ibrahim. |

Les notifications utilisent les clés VAPID de la section 11 ; les emails, le fournisseur de la section 7.

## 17. Extension : paquet pour le Chrome Web Store

Rien à mettre sur un serveur : deux variables **au moment de construire le paquet** (`pnpm extension:pack`). Procédure : [docs/WEB-STORE.md](WEB-STORE.md).

| Variable | Statut | Exemple / format | À quoi elle sert |
|---|---|---|---|
| `VITE_DEFAULT_API_BASE_URL` | Recommandé pour la publication | `https://api.votre-domaine.fr` | Adresse d'API proposée par défaut dans les options de l'extension (sinon `http://127.0.0.1:8787`, signalé par le paquet). |
| `EXTENSION_API_ORIGIN` | Recommandé pour la publication | `https://api.votre-domaine.fr` (origine HTTPS, sans chemin) | Réduit l'autorisation facultative de la version publiée à cette seule origine (sinon `https://*/*`, examen approfondi probable). |
| `EXTENSION_ALLOW_LOCAL_API` | Tests seulement | `true` | Garde les origines `http://` locales dans le paquet ; le contrôle le refuse alors : jamais pour une publication. |

## 18. Publicité (Google Ads, Google Analytics 4, pixel Meta)

Identifiants **publics**, à saisir dans Netlify (comme la section 1), **vides par défaut** : sans eux, aucun bandeau de cookies, aucun script de Google ni de Meta, aucun appel réseau. Avec eux, les scripts ne se chargent qu'**après l'accord du visiteur** (bandeau « Tout refuser / Personnaliser / Tout accepter », choix gardé six mois). Détails : [VITRINE.md](VITRINE.md), « Publicité ».

| Variable | Statut | Exemple / format | À quoi elle sert |
|---|---|---|---|
| `VITE_GOOGLE_ADS_ID` | Facultatif | `AW-123456789` | Google Ads : conversions des campagnes (catégorie « Publicité »). |
| `VITE_GOOGLE_ADS_SIGNUP_LABEL` | Facultatif | étiquette de conversion, ex. `AbCdEf123` | Conversion « inscription réussie » (compte réel, jamais la démonstration). |
| `VITE_GOOGLE_ADS_TRIAL_LABEL` | Facultatif | étiquette de conversion | Conversion « clic sur l'essai » (tout lien vers `/inscription`). |
| `VITE_GA4_ID` | Facultatif | `G-XXXXXXXXXX` | Google Analytics 4 : pages vues de la vitrine (catégorie « Mesure d'audience »). |
| `VITE_META_PIXEL_ID` | Facultatif | `123456789012345` | Pixel Meta : `PageView`, `CompleteRegistration`, `ClicEssai` (catégorie « Publicité »). |

Une valeur mal formée est ignorée (rien n'est chargé). **En même temps** que le premier identifiant : remplacer la ligne `Content-Security-Policy` de `netlify.toml` (et de `deploy/netlify/_headers`) par celle, prête, qui est en commentaire juste en dessous ; le build prévient si elle manque. Dans Google Analytics, désactiver « Pages vues selon l'historique du navigateur » (mesure améliorée) : la vitrine envoie elle-même ses pages vues, et l'application ne doit pas être mesurée.

## 19. Etsy : retrait automatique des annonces vendues ailleurs (facultatif)

Sans ces clés, aucun appel à Etsy : les retraits Etsy restent des tâches « À retirer manuellement » (CONNECTORS.md, « Multi-canal »). API et worker :

| Variable | Exemple | Rôle |
|---|---|---|
| `ETSY_API_KEY` | keystring de l'application Etsy | Clé de l'application (et `client_id` OAuth) |
| `ETSY_SHARED_SECRET` | secret partagé de l'application | Joint à la clé dans l'en-tête `x-api-key` |
| `ETSY_REDIRECT_URI` | `https://api.selio.fr/api/channels/etsy/callback` | Adresse de retour déclarée dans l'application Etsy |
| `CRON_STOCK_SYNC` (worker) | `* * * * *` | Passage de la synchronisation du stock |

## Réglages faits dans l'application (pas des clés)

- **Extension navigateur** : Pas de variable : dans Selio › Comptes Vinted › « Avancé — relier l'extension Selio », créez un jeton d'extension, puis collez l'adresse de l'API et le jeton dans les options de l'extension.
- **Selio Track (Pro et Agence)** : filtres suivis (5 en Pro, 25 en Agence), scans de niche, recherches par photo, dans l'espace Track. Le panneau « Comparables Selio » de l'extension utilise le même jeton d'extension (portée `capture:items`, présente par défaut), sans réglage de plus.
- **Radar Auto (achat auto)** : Page « Achat auto » : seuil de note (85 conseillé), plafond par jour, prix maximal par article, délai d'annulation, compte Achat. Désactivé par défaut ; l'activation est refusée tant que `RADAR_AUTO_ENABLED=false` (section 11), et elle est réservée aux comptes de l'équipe (docs/RADAR.md §6).
- **Selio Radar** : sur chaque recherche, source (simulateur ou en direct depuis le compte Achat relié à Selio Cloud) et priorité (3 recherches au plus) ; réglages des alertes (note minimale, 75 par défaut ; heures calmes) et pages lues par minute (10 par défaut).
- **Notifications sur le téléphone** : Paramètres › Notifications, appareil par appareil (sur iPhone, Selio ajouté à l'écran d'accueil). Exige les clés VAPID (section 11).
- **Coût réel d'achat** : Page « Achat auto » : protection acheteurs = part fixe + pourcentage (par défaut 0,70 € + 5 %, modifiable).
- **Dressing intelligent** : Republication conseillée après 7 jours (réglable : 5 à 30 jours).
- **Rôles d'équipe** : Paramètres › Comptes et accès : titulaire, administrateur, exécuteur (publie et répond, **sans les finances**), contributeur photos (consulte les articles, ajoute des photos, lance le générateur), lecture seule (le comptable).
- **Assistant IA** : Paramètres › Assistant IA : ton, signature, validation avant envoi, quota mensuel.
- **Négociation avancée** : Automatisation › Négociation automatique : offres sur un lot (remise maximale de lot, 25 % par défaut, jamais sous la somme des planchers), relance après 24 h (proposée en Pro, automatique en Agence, rien en Starter), situations par mots-clés (exemples proposés, désactivés tant que vous ne les choisissez pas), étape « Limites de Vinted » (statut « À mesurer » et formulaire de mesure pour les administrateurs).
- **Migration depuis un autre outil** : Paramètres › Migration : texte collé, captures ou fichier de portabilité RGPD, écran « ancien → nouveau », champs appliqués un par un. Aucun identifiant de l'autre outil n'est demandé.
- **Fonctions de vente** : seuils de déclaration affichés dans Analyses (`settings.thresholds` : 30 ventes, 2 000 €, alerte à 80 % ; modifiables par `PATCH /api/org` si les seuils légaux changent, pas encore d'écran) ; lots intelligents (`settings.bundles`, Stock › Lots) ; marge de bout en bout dans Analyses ; contrôle des photos et des mesures sur la fiche d'un article.
- **Selio Studio** : dans Studio, « Préparer » (tri des photos, étiquette, mesures) puis « Générer » ; les photos sont réduites dans le navigateur (1 024 px, JPEG 80) ; « partager anonymement la mesure » à la validation ; page « Photos portées » (file de nuit, quota, accord explicite pour un dépassement si le serveur l'ouvre). Base des références de tailles : import par l'opérateur (`POST /api/admin/size-references`, CSV ou JSON sans aucune colonne personnelle, STUDIO.md §5).

## Inutile

- Aucune clé Vinted aujourd'hui : hors de l'API Vinted Pro Integrations (réservée aux comptes Pro admis par Vinted, accès à demander, connecteur `vinted_pro` préparé sans aucun appel — docs/CONNECTORS.md), Vinted ne propose pas d'API publique pour les vendeurs. La lecture et l'aide à la publication passent par l'extension Selio, dans votre navigateur, avec votre session. Selio Cloud ne demande pas non plus de mot de passe Vinted : le client se connecte lui-même dans la fenêtre sécurisée. Selio Radar lit avec cette même session, celle du compte Achat.
- Aucune clé OpenAI ou autre IA payante : Selio est prévu pour votre modèle personnel (Ollama).
- Aucun secret dans Netlify : seules les variables VITE_ ci-dessus, qui sont publiques (adresse de l'API, tarifs indicatifs, mentions des factures).
- Aucune autre clé de paiement : tout passe par Revolut (section 5), et seul le serveur détient la clé secrète. Le navigateur ne reçoit que le jeton public d'une commande, consommé par le formulaire Revolut.
- Aucune clé Supabase (anon / service) : la base est un PostgreSQL 16 standard (Docker sur le serveur). Vous pouvez l'héberger chez Supabase ou un autre Postgres managé : seule DATABASE_URL change.
- Aucun service de notification payant (ni Firebase, ni OneSignal) : les notifications Web Push passent par les services gratuits des navigateurs, signées par vos propres clés VAPID (section 11).

## Mise en ligne pas à pas

### Démo seule (aucune clé)

1. Télécharger livraison/selio-demo-netlify.zip depuis la branche de production du dépôt selio sur GitHub (celle que Netlify construit).
2. Le décompresser, puis glisser le DOSSIER obtenu sur https://app.netlify.com/drop (ou, pour mettre à jour un site existant : Netlify › Deploys › glisser le dossier).
3. C'est en ligne : la démo tourne dans le navigateur, données fictives.

### Site relié à GitHub (mises à jour automatiques)

1. Netlify › Add new site › Import from Git › dépôt selio › la branche de production.
2. Netlify lit netlify.toml : commande « pnpm build:web », dossier publié apps/web/dist. Rien à changer.
3. Ajouter VITE_API_BASE_URL quand l'API sera en ligne (sinon : démo seule).

### Mode connecté (vrais comptes, base de données)

1. Louer un serveur Linux (VPS) et y installer Docker.
2. Cloner le dépôt, copier apps/api/.env.example vers deploy/.env et remplir les sections 2, 3 et 4 (puis 5 pour le paiement Revolut, 7 et 8 quand le service d'email et MinIO sont choisis, 11 pour les clés des notifications ; section 12 : rien à changer, Track reste sur le simulateur ; section 13 : rien à changer non plus, les photos portées restent sur « noop » ; section 14 : aucune variable).
3. docker compose -f deploy/docker-compose.prod.yml up -d --build (migrations comprises, jusqu'à la 0015 : paiement et factures, Selio Cloud, Selio Radar, Selio Track et estimation des prix, Studio façon Kavis : références de tailles, préparations, photos portées ; négociation avancée et migration : mesures des limites de Vinted, correspondances de migration).
4. Mettre Caddy devant l'API (deploy/Caddyfile) pour le HTTPS, puis renseigner VITE_API_BASE_URL dans Netlify.
5. Mettre en place la sauvegarde chiffrée de la nuit et le test de restauration mensuel (section 10, docs/SAUVEGARDE.md) avant d'accueillir de vrais clients.

### Brancher mon IA perso et ses deux modèles

1. Sur la machine : installer Ollama, puis ollama pull <modèle de texte donné par Ibrahim>, ollama pull qwen3-vl:8b et ollama pull qwen3-embedding:0.6b ; régler OLLAMA_MAX_LOADED_MODELS=3 et OLLAMA_KEEP_ALIVE=30m (docs/OLLAMA-SETUP.md).
2. Renseigner AI_PROVIDER=ollama, OLLAMA_BASE_URL, OLLAMA_MODEL, OLLAMA_VISION_MODEL, OLLAMA_EMBED_MODEL côté API et worker.
3. Lancer pnpm ai:diagnose (les trois modèles doivent être « présent » ; la ligne OCR peut rester « non configuré »), puis pnpm ai:bench, puis vérifier Paramètres › Assistant IA (« Opérationnel »).
4. Pour Studio : lancer pnpm studio:eval sur nos photos (docs/STUDIO.md §6) et reporter le rapport ; tant que ce n'est pas fait, l'écran dit « précision à mesurer ».

## Sécurité

- Ne commitez jamais de fichier `.env` (déjà ignoré par Git).
- Sauvegardez `SECRETS_ENCRYPTION_KEY` séparément de la base.
- N'exposez pas le port 11434 d'Ollama sur Internet : VPN ou passerelle authentifiée.
- En production, le serveur refuse de démarrer si `COOKIE_SECURE` n'est pas `true`, si `AI_PROVIDER=mock` ou si `ALLOW_AI_FALLBACK=true`. Il démarre mais avertit si `EMAIL_PROVIDER=noop` (aucun email envoyé) ou si `STORAGE_ENDPOINT` est vide (pas de photos).
- `SMTP_URL`, `STORAGE_SECRET_KEY`, `REVOLUT_SECRET_KEY`, `REVOLUT_WEBHOOK_SECRET` et `VAPID_PRIVATE_KEY` sont des secrets au même titre que `SECRETS_ENCRYPTION_KEY` : fichier `.env` du serveur seulement, jamais dans Netlify ni dans le navigateur. `VAPID_PUBLIC_KEY` n'est pas secrète (le navigateur la reçoit), mais elle va avec la clé privée.
- Sauvegarde : `/etc/selio/backup.env`, `rclone.conf` et le fichier de phrase de passe gpg sont des secrets (`chmod 600`). La clé **privée** age n'est jamais sur la machine. Les `.env` ne sont pas dans la sauvegarde automatique : copie chiffrée à part (docs/SAUVEGARDE.md §1.1).
- Selio Cloud : `CLOUD_ENABLED=false` par défaut, ouverture progressive (avis de l'avocat favorable, 26 novembre 2026) ; `CLOUD_HEAVY_ACTIONS=false` tant qu'Ibrahim n'a pas décidé.
- Selio Track : `TRACK_LIVE_ENABLED=false` par défaut, ouverture progressive (avis de l'avocat favorable, 26 novembre 2026) ; `TRACK_SELLER_ANALYSIS_ENABLED=false` (RGPD, refusée). Aucun secret propre à Track ni au modèle de prix.
- Selio Radar : `RADAR_AUTO_ENABLED=false` et `RADAR_REAL_PURCHASE=false` (D11) ; Radar Auto n'est pas activable pour les clients sur l'adresse partagée tant qu'Ibrahim n'a pas tranché. Pour un test de l'équipe, `RADAR_AUTO_ORG_IDS` limite Radar Auto à ses organisations (obligatoire en production), puis tout revient à `false`.
- Selio Studio : `WORN_PHOTO_PROVIDER=noop` tant qu'Ibrahim n'a pas choisi un fournisseur de photos portées (`mock` est refusé en production) et `WORN_OVERAGE_ENABLED=false` tant que le prix du dépassement n'est pas fixé ; `OLLAMA_OCR_MODEL` vide tant que le modèle OCR d'essai n'a pas été vérifié sur la machine. Aucun secret propre à Studio.
- `REVOLUT_MODE=live` sans `REVOLUT_LIVE_ALLOWED=true` arrête le démarrage : impossible d'encaisser de l'argent réel par inadvertance.
