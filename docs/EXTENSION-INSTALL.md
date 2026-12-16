# Extension navigateur — installation non empaquetée

_Mis à jour le 29 novembre 2026 : version 0.3.0 — association automatique (plus de jeton à copier), compte Vinted relié en un clic, outils Selio sur les pages Vinted (expérimentaux), LISEZ-MOI.txt dans le zip._

État : **construite et testée sur fixtures, expérimentale**. Les adaptateurs de page doivent être validés sur le site réel avant toute annonce de compatibilité. Tout ce qui lit une page de Vinted (membre connecté, notifications, commandes, formulaire « Vendre », dressing) n'a été vérifié que sur des pages **synthétiques**.

> **Correctif important (0.3.0)** : jusqu'à la 0.2.0, `content.js` contenait un non-caractère Unicode (U+FFFF, écrit tel quel par le minificateur à partir du lecteur HTML des adaptateurs). Chrome refuse alors de charger toute l'extension (« Could not load file 'content.js' for content script. It isn't UTF-8 encoded. »). Le code source est corrigé et le build réécrit désormais tout non-caractère (`scripts/finalize.mjs`, contrôlé par `inspectBundle`). C'est très probablement l'échec rencontré au chargement du dossier décompressé.

## Installer depuis le site (parcours guidé, recommandé)
Le site public sert lui-même l'extension : **`/extension/selio-extension.zip`** (avec sa fiche `/extension/selio-extension.json` : version, taille, empreinte, adresses de l'API et du site). Le zip est **reconstruit à chaque build Netlify** de la cible « public » (`pnpm build:site` → `apps/web/scripts/extension-zip.mjs`) ; il n'est jamais committé. Il contient à sa racine `manifest.json` **et `LISEZ-MOI.txt`** (« Choisissez le dossier qui contient manifest.json », avec le schéma du dossier).

Dans l'application : **Démarrage** (`/app/onboarding`, étape « Extension et comptes Vinted ») ou **Comptes Vinted** (`/app/accounts`). Trois étapes :

1. **Télécharger** : « Télécharger l'extension » (`selio-extension.zip`). Sur un ordinateur, avec Chrome, Edge ou Brave.
2. **Installer** :
   - décompresser : **Windows** : clic droit › « Extraire tout… » › « Extraire » ; Windows crée un dossier `selio-extension` dans lequel `manifest.json` est directement visible (le zip n'a pas de dossier intérieur). **Mac** : double-clic (Safari l'a parfois déjà décompressé) ; le dossier `selio-extension` apparaît dans Téléchargements. Ranger ce dossier à un endroit stable (Documents) ;
   - ouvrir `chrome://extensions` (ou `edge://extensions`, `brave://extensions`), activer le **Mode développeur**, **Charger l'extension non empaquetée** → **choisir le dossier qui contient `manifest.json`** (pas le .zip) ; schéma du dossier dans le guide ;
   - épingler l'extension ;
   - revenir sur Selio, **connecté** : l'extension s'y relie **toute seule** (« Extension reliée »). À l'installation, l'extension ouvre elle-même Selio (`/app/onboarding`).
3. **Ajouter les comptes Vinted** : ouvrir vinted.fr (.be, .com) connecté au compte, cliquer le logo Selio (pièce de puzzle › Selio ; autoriser l'accès au site si Chrome le demande) : le panneau Selio s'ouvre sur la page, « Connectez votre compte Vinted à Selio » › **« Relier @pseudo »** › « Compte … relié à Selio ». Déjà relié : rien n'est demandé. Pas connecté à Vinted : « Connectez-vous d'abord à Vinted ». Plusieurs comptes : un compte Vinted par profil Chrome (extension installée dans chaque profil). **Aucun mot de passe Vinted n'est jamais demandé.**
4. (Comptes Vinted) **Configuration de départ** : marges et négociation, automatisations, Studio.

## Publier une nouvelle version pour les clients

1. Monter la version dans `apps/extension/package.json` et `apps/extension/manifest.json` (le test `auto.test.ts` la vérifie), pousser sur `main`.
2. Netlify (relié au dépôt GitHub, branche `main`) reconstruit le site **et le zip** : `/extension/selio-extension.zip` et `/extension/selio-extension.json` donnent la nouvelle version.
3. Chaque extension installée lit `selio-extension.json` au démarrage de Chrome et toutes les 6 h : pastille « ↑ » sur l'icône et, dans le popup, « Nouvelle version x.y.z disponible » avec le lien du zip. Le client remplace les fichiers du dossier de l'extension puis clique sur ↻.

Une extension installée depuis un zip (mode développeur) ne peut pas se remplacer seule : c'est une règle de Chrome. Pour des mises à jour 100 % automatiques chez les clients, publier sur le Chrome Web Store (même en « non répertoriée ») : `pnpm --filter @selio/extension store:pack`, fiches dans `apps/extension/store/`.

## Association automatique : fonctionnement et sécurité
- **Script du site** (`selio-site.js`) déclaré dans le manifeste **seulement** pour l'origine HTTPS du site Selio (`VITE_SELIO_SITE_URL`, sinon `URL` de Netlify, au build du zip) et, en développement seulement, `localhost` / `127.0.0.1` (retirés du zip d'un site HTTPS et du paquet du Chrome Web Store). Cadre principal seulement. Il marque la page (`data-selio-extension`) et répond au `ping` de l'application par un `hello` (version, reliée ou non, organisation, jeton refusé) — **jamais de jeton**.
- **Application** (`apps/web/src/lib/extension-bridge.ts`, monté dans la mise en page) : personne connectée, rôle autorisé (`tokens.manage`), extension non reliée à **cette** organisation ou jeton refusé → `POST /api/extension-tokens/auto` (session par cookie, `SameSite=Lax`, refus de `Sec-Fetch-Site: cross-site`, corps JSON obligatoire, 20 par heure, réponse `no-store`) → jeton remis par `window.postMessage(…, location.origin)`. Jamais affiché, jamais dans `localStorage`/`sessionStorage` ; une tentative par organisation et par page. En démonstration : jamais.
- **Service worker** : n'accepte `sitePair` que d'un script de l'extension sur une origine du site déclarée (`senderKind` = « selio » : identifiant de l'extension, cadre principal, adresse ET onglet sur l'origine déclarée, origine du cadre cohérente). L'adresse de l'API doit être celle du site ou une origine de `host_permissions` (jamais une adresse libre). Ping de l'API, enregistrement (jeton, organisation, site), puis **auto-révocation de l'ancien jeton** (`POST /api/ext/token/revoke`). Un script de page Vinted ne peut jamais envoyer `sitePair` ; aucune page web ne parle directement à l'extension (pas d'`externally_connectable`).
- **Autorisation du navigateur** : l'origine HTTPS de l'API étant connue au build, elle est **déclarée dans `host_permissions`** du zip (aucun clic de plus). Sinon (adresse non déclarée) : l'association attend 10 min dans `chrome.storage.session` (mémoire seulement), le guide affiche **« Activer l'extension »**, qui ouvre la page de l'extension où « Activer l'extension » demande l'autorisation (un geste de l'utilisateur est exigé par Chrome).
- **Réassociation** : jeton révoqué (401 → « jeton refusé ») ou autre organisation → nouvelle association automatique à la prochaine page de Selio. Les jetons d'association jamais utilisés depuis plus de 2 minutes sont révoqués au jeton suivant.
- **Secours** : options de l'extension › « Avancé — relier avec un jeton » ; Comptes Vinted › « Avancé — jetons de l'extension Selio » (liste, révocation, jeton manuel).

## Construire à la main (développement)
```bash
pnpm build:extension      # → apps/extension/dist (API par défaut : VITE_DEFAULT_API_BASE_URL, sinon http://127.0.0.1:8787 ; script du site sur localhost)
VITE_API_BASE_URL=https://seliovprod.netlify.app pnpm build:site   # site public + apps/web/dist/extension/selio-extension.zip (SELIO_SITE_URL facultatif, sinon URL)
```
Contrôles dans Chromium : `cd apps/extension && node scripts/check-extension.mjs` (service worker, popup, options) et **`node scripts/check-pairing.mjs`** (fausse page Selio locale : association automatique sans jeton tapé ; origine non déclarée : extension absente). Chromium de Playwright requis (`PLAYWRIGHT_CHROMIUM_PATH` si besoin).

## Utiliser
- Page **article** sur vinted.fr : bouton « Selio · article » → aperçu des champs lus, prix d'achat facultatif, **Capturer vers le stock** (statut « en stock », à compléter dans l'application).
- Page **article**, section **« Comparables Selio »** (Selio Track, offres Pro et Agence) : à l'ouverture du panneau, Selio estime le prix de l'article et affiche la fourchette **P25 / P50 / P75**, la position du prix affiché (sous, dans ou au-dessus de la fourchette), les **trois stratégies** (vente rapide, standard, marge maximale), le délai de vente estimé, le **nombre de comparables**, la **méthode** (ventes proches, même marque et catégorie, modèle de prix, ou les deux) et la confiance. « Données de démonstration » s'affiche quand le modèle de prix a été entraîné sur le simulateur, « Pas assez de références » quand aucun prix ne peut être proposé. C'est une estimation : rien n'est modifié sur la page. Méthode : [PRIX.md](PRIX.md).
  - **Ce qui part vers Selio** : le titre, la marque, la taille, l'état et le prix de l'article, rien d'autre (la catégorie n'est pas lue par l'adaptateur v1 et part vide : les comparables sont alors cherchés dans toutes les catégories). Jamais le pseudo du vendeur, les photos, la description, l'adresse ni la référence de l'annonce. Rien n'est enregistré.
  - **États** : « Recherche des ventes comparables… » ; **hors ligne** (Selio injoignable, bouton « Réessayer ») ; **non relié** (extension sans jeton : rien n'est envoyé) ; **« Track est compris à partir de Pro »** (offre Free ou Starter) ; erreur (trop de demandes, réponse inattendue) avec « Réessayer ».
- Page **conversation** : « Règles de prix » (plancher, marge, vérification de l'offre détectée) et « Préparer une réponse » (brouillon validé par vos règles). **Insérer dans le champ de réponse** ne fait qu'insérer : vous relisez et cliquez vous-même sur Envoyer.
- **Automatisation complète dans ce navigateur** (version 0.2.0, **désactivée par défaut**, D64) : voir la section suivante.
- Popup : état de l'association, « Automatisation complète : active / en pause (raison) / désactivée », page prise en charge ou non, **Vérifier cette page** (adaptateur, champs reconnus/manquants, et ce que le bot trouve : compte connecté, liste des conversations, conversation, zone de réponse, bouton « Envoyer », champ du prix, bouton « Enregistrer ») ; l'historique des diagnostics est visible dans les Options.

### Vérifier le bot sur le vrai Vinted (à faire par le vendeur, connecté)

Rien n'est cliqué, saisi ni envoyé : l'extension regarde seulement la page.
1. Ouvrir `vinted.fr/inbox` (la messagerie), cliquer sur l'icône Selio, puis **Vérifier cette page**.
2. Ouvrir une conversation, **Vérifier cette page**.
3. Ouvrir une de ses annonces, « Modifier l'annonce », **Vérifier cette page** (ne pas enregistrer).
4. Pour chaque ligne « ✗ » : **Copier le rapport** et l'envoyer au développeur. Le rapport ne contient que la structure de la page (boutons, champs, identifiants techniques), jamais de message, pseudo ni prix.

## Automatisation complète dans ce navigateur (sans Selio Cloud)

Décision d'Ibrahim du 27 novembre 2026 ([DECISIONS.md](DECISIONS.md) D64) : le plein automatique de Selio Cloud (lecture de la messagerie, réponses et négociation sans validation) marche aussi **sans Cloud**, par l'extension, **tant que le Chrome du vendeur est ouvert**.

**Activer** : accepter d'abord le texte d'accord dans Selio (Selio Cloud › Accord, version `2026-11-27.2`, qui décrit ce mode), puis Options de l'extension › « Automatisation complète dans ce navigateur » › activer le compte Vinted connecté dans ce navigateur (un seul compte par navigateur). L'interrupteur est **enregistré sur le serveur** (table `extension_autos`) : c'est ce qui fait router les réponses vers ce navigateur.

**Fonctionnement** (`apps/extension/src/background/auto.ts`, `src/content/auto.ts`, `packages/core/src/services/extension-auto.ts`) :
1. Le service worker se réveille par `chrome.alarms` (aucun processus permanent) et demande au serveur **`GET /api/ext/auto/next`**. **Le serveur décide** : interrupteur, accord courant, arrêt global, pause venue de Vinted, coupe-circuit, heures actives, une action à la fois, plafond horaire (12), délai humain (3 min + 0 à 4 min), plafond du jour de l'offre. Il répond « attendre » (avec la raison et le délai du prochain réveil), « lire la messagerie » ou « envoyer » (texte déjà préparé et revérifié par le serveur).
2. Pour agir, l'extension ouvre un **onglet inactif** (`chrome.tabs.create({ active: false })`) sur la messagerie ou la conversation (vinted.fr/.be/.com seulement, adresse revérifiée), son script de page lit le DOM (liste : adaptateur `v1-inbox` ; conversation : `parseConversationPage`), puis l'onglet est refermé. **Aucun `fetch()` vers Vinted, aucun cookie lu.**
3. Envoi : la conversation doit être **reconnue avant d'écrire** (aucun clic à l'aveugle), le texte est mis dans le champ de réponse, clic sur « Envoyer », **confirmation** quand le message apparaît (même logique que `PlaywrightRunner.sendMessage`). Sans confirmation : effets « inconnus », **jamais renvoyé**. Un seul envoi par onglet ; un message non remis au script est réessayé, un message remis sans réponse ne l'est jamais.
4. `detectBlock` (partagé avec le Cloud par `@selio/cloud/browser`) sur chaque page : au **premier** CAPTCHA, avertissement, blocage ou « trop de requêtes », arrêt et compte rendu ; le serveur **met l'automatisation du compte en pause**, prévient les propriétaires par email, ne retente rien ; reprise dans les Options en confirmant avoir vérifié le compte.
5. Compte rendu `POST /api/ext/auto/report` : même enregistrement que la lecture du Cloud (messages sans doublon, règles lancées aussitôt, réponse rédigée par l'IA sinon gabarit). Journal de Selio Cloud, source **« Navigateur »**.

**Routage** : compte actif dans Selio Cloud → le Cloud ; sinon, automatisation complète activée et extension vue depuis moins de 30 min → tâche « navigateur » **en file** (sauf règle « Validation avant envoi ») ; sinon, comportement habituel (à valider). Couper l'interrupteur remet les envois en file à valider.

**Limites** : comme pour le Cloud, les pages de la messagerie n'ont pas été observées en réel (adaptateur sur données synthétiques). L'extension ne lit que le HTML (pas de JSON de Vinted) ; ouvrir une conversation peut la marquer comme lue. Navigateur fermé ou en veille : rien ne se passe (Selio Cloud prend le relais s'il est actif).


## Outils Selio sur Vinted (0.3.0, EXPÉRIMENTAL)
Aucune page réelle de Vinted n'a été observée : tout repose sur l'adaptateur `vinted-tools-v1` (`packages/connectors/src/vinted/adapters/v1-tools.ts`), construit sur des fixtures synthétiques. Structure non reconnue : message clair et **diagnostic de structure seulement** (compteurs, préfixes de `data-testid`), jamais de texte de la page. Aucune requête vers Vinted, aucun cookie, **aucun clic sur un bouton de Vinted**.

- **Compte relié en un clic** : membre connecté lu dans le JSON déjà chargé par la page (`__NEXT_DATA__`, clé du compte connecté) ou dans le menu du compte de l'en-tête (jamais le lien du vendeur d'une annonce). `POST /api/ext/vinted-accounts/link` : compte repris (numéro de membre, sinon pseudo) ou créé par le même chemin que « Ajouter un compte Vinted » (quota de l'offre, catégorie « Vente », modifiable ensuite).
- **Messages aux favoris** : notifications « mis en favori » affichées sur la page ; « Relancer » → `POST /api/ext/favorites/relance`. Le serveur rend le texte du bot (Automatisation › Favoris : message, remise jamais sous le plancher, une fois par membre) et **met l'envoi dans la file de l'automatisation complète** (`/api/ext/auto/next` décide du moment : heures actives, délai humain, plafonds). Limite honnête : il faut une conversation Vinted déjà connue de Selio avec ce membre et l'automatisation complète activée ; sinon le texte s'affiche avec « Copier le message » (envoi à la main). Une conversation dont le dernier message est déjà le vôtre est écartée par le serveur (`already_answered`).
- **Générer les bordereaux** : liens de bordereaux présents sur la page des commandes (https, domaines Vinted seulement) ; « Ouvrir le bordereau suivant (n/N) » ouvre **un onglet par clic** ; l'impression reste à faire (Ctrl + P).
- **Transférer vers un autre compte** : sur sa propre annonce, « Transposer » enregistre titre, description, prix, marque, taille, état et adresses des photos (`POST /api/ext/transfers`, table `extension_transfers`, migration 0028). Connecté à l'autre compte, la page « Vendre » (`/items/new`) affiche « Article à transférer : … » › « Pré-remplir le formulaire » (titre, description, prix ; la personne complète marque, taille, état et **publie elle-même**) › « Marquer comme transféré ». **Les photos ne sont pas copiées** : le navigateur interdit de remplir un champ de fichier depuis un script ; elles sont proposées en liens à enregistrer puis ajouter.
- **Dressing intelligent** : sur son propre dressing (`/member/<son numéro>`), « Afficher Selio sous mes annonces » → sous chaque carte (hôte isolé, shadow DOM fermé) : marge projetée (rôle avec finances), jours en stock, note, action conseillée (`POST /api/ext/dressing`), et les icônes **Republier, Hausse de prix, Baisse de prix, Enregistrer les modifications de l'annonce, Transposer vers un autre compte, Planifier**. Chaque action demande une confirmation. Republier / hausse / baisse / planifier → `POST /api/ext/listing-actions` : tâche enregistrée dans Selio (`runs_in = 'browser'`, jamais exécutée par le worker) ; **hausse / baisse de prix** : faite par l'extension (page « Modifier l'annonce », nouveau prix, « Enregistrer ») avec l'automatisation complète du compte (D74) ; **republier** reste « en attente d'activation », rien n'est fait sur Vinted. « Enregistrer les modifications » (sur la page de l'annonce) → `POST /api/ext/listing-sync` : titre, description, prix, marque, taille, état mis à jour dans le stock Selio (créé si absent). Ces icônes ne mènent pas aux réglages de la « Gestion de stock intelligente ».
- **Barre d'outils de l'annonce** : capture vers le stock, comparables (existants), et les mêmes actions sur sa propre annonce.

## Permissions et sécurité
- `storage`, `activeTab`, `alarms` (automatisation complète, seulement si elle est activée) ; script de page sur `vinted.fr/.be/.com` ; script d'association sur l'origine du site Selio seulement ; accès déclaré (`host_permissions`) à l'origine HTTPS de l'API Selio seulement ; autorisation facultative pour le secours manuel. Pas de `tabs`, `cookies`, `webRequest`, `externally_connectable`.
- Aucun mot de passe, cookie ou session Vinted n'est lu ni stocké ; aucun CAPTCHA n'est contourné. Sans l'automatisation complète, aucun clic n'est effectué à votre place ; avec elle (activée par vous), seuls les envois décidés par le serveur Selio sont faits, dans l'onglet ouvert par l'extension.
- Le jeton reste dans le stockage de l'extension (service worker) ; il ne transite que de l'API à l'application Selio, puis de la page du site au script de l'extension (même origine) ; révocable depuis Selio ; expiration 90 jours ; auto-révoqué à la dissociation et à chaque nouvelle association.
- Comparables : le content script n'envoie au service worker que les six champs de l'article (schéma strict) ; le service worker les revalide avant `POST /api/ext/comparables` et revalide la réponse ; texte seulement dans le panneau, qui suit la charte (rôles de `tokens.css`).

## Révoquer / dissocier
- Depuis Selio : Comptes Vinted › « Avancé — jetons de l'extension Selio » › **Révoquer** (le popup affiche « Jeton refusé » ; la prochaine page de Selio relie à nouveau l'extension si vous êtes connecté).
- Depuis l'extension : Options › **Dissocier** (révoque le jeton et efface le stockage local).

## À faire côté production (PC / site)
- Variables du build Netlify « public » : `VITE_API_BASE_URL` (API, HTTPS) ; `SELIO_SITE_URL` facultatif (sinon `URL` de Netlify). Reconstruire le site (`pnpm build:site`) pour servir le zip 0.3.0.
- API : appliquer la migration **0028** (`pnpm db:migrate`) et redéployer l'API (nouvelles routes `/api/extension-tokens/auto` et `/api/ext/*`).
- Chez chaque utilisateur : supprimer l'ancienne extension, décompresser le nouveau zip, « Charger l'extension non empaquetée » sur le dossier qui contient `manifest.json`, puis ouvrir Selio connecté.

## Mettre à jour un adaptateur
Lancer le diagnostic sur la page concernée, relever les champs manquants, créer `packages/connectors/src/vinted/adapters/v2.ts` avec une fixture, puis reconstruire l'extension.
