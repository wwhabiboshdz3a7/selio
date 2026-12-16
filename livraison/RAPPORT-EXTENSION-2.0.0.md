# Extension Selio 2.0.0 — rapport

_16 décembre 2026_

## 1. Le jeton qui ne se créait pas

**Ce qui a été testé.** Le parcours complet a été rejoué dans un vrai Chromium, avec la vraie API, Postgres et Redis lancés en local :

- inscription ;
- page Démarrage ;
- `POST /api/extension-tokens/auto` ;
- message `pair` vers le service worker.

Il a été rejoué deux fois :

- avec le build de développement ;
- avec **le zip du Store**, servi en HTTPS sous le nom `seliovprod.netlify.app` (redirigé en local), avec un relais `/api/*` comme Netlify et des cookies `Secure`.

**Résultat : avec le code actuel, la liaison marche dans les deux cas.** Le manifeste du Store est correct : `https://seliovprod.netlify.app/*` est bien déclaré dans `host_permissions` et dans les `matches` de `selio-site.js`.

La panne chez les clients vient donc de l'usage réel. Voici ce qui a été trouvé et corrigé :

| # | Cause | Effet chez le client | Correction |
|---|---|---|---|
| 1 | Chrome **n'injecte pas** les scripts d'une extension dans les onglets déjà ouverts. Le guide dit « Ajouter à Chrome, puis revenez sur Selio » : l'onglet Selio est déjà ouvert, donc le pont `selio-site.js` n'y existe pas. | Rien ne se passe, aucun jeton n'est demandé. | À l'installation et à chaque mise à jour, l'extension **recharge les onglets Selio ouverts** et met l'onglet Démarrage au premier plan. Aucune permission de plus. |
| 2 | Les erreurs étaient **muettes** : affichées seulement à l'étape 4 du Démarrage, avec un texte technique. | Le client ne sait pas pourquoi ça ne marche pas. | Message clair pour chaque cause (voir plus bas). Un encart « Extension Selio » apparaît sur **toutes** les pages de l'appli, avec « Réessayer » et le repli par jeton. |
| 3 | Le préfixe du jeton était tiré en base64, puis débarrassé de `-` et `_`. Environ 1 fois sur 600, il restait moins de 4 caractères. | Jeton refusé par l'extension et par l'API, au hasard. | Préfixe tiré en hexadécimal (`slx_` + 6 caractères), avec un test sur 10 000 tirages. |
| 4 | La commande du Store ne fixe pas `VITE_SELIO_SITE_URL`. | À l'installation, l'extension ouvrait ses Options au lieu de Selio. | L'adresse du site est lue dans le manifeste. |
| 5 | Une adresse d'API différente de celle du site (variable Netlify `VITE_API_BASE_URL`) était refusée. | « Adresse de l'API refusée ». | Repli sur l'adresse du site lui-même, qui relaie `/api/*`. Une adresse étrangère n'est jamais appelée. |
| 6 | N'importe quelle panne passagère (404, réseau) affichait « Jeton refusé ». | Fausse alerte. | « Jeton refusé » ne s'affiche que si l'API a vraiment refusé le jeton (401). |

**Vérifié ensuite sur la vraie production** (`seliovprod.netlify.app`, le 16 décembre à 21 h 37) :

- `GET /api/health` répond 200 : base, Redis et file d'attente OK ;
- `POST /api/extension-tokens/auto`, `POST /api/extension-tokens` et `GET /api/ext/ping` répondent 401 sans session. Les routes existent donc : le PC est à jour ;
- le site en ligne est compilé avec `VITE_API_BASE_URL = https://seliovprod.netlify.app` et contient le pont de liaison.

Le serveur et le site ne sont donc pas en cause. **La cause la plus probable est la n° 1** : l'onglet Selio, déjà ouvert pendant l'installation depuis le Store, ne voit jamais l'extension tant qu'il n'est pas rechargé. S'y ajoute peut-être une version publiée plus ancienne : la version 2.0.0 affiche désormais « Extension trop ancienne » quand c'est le cas.

Un seul cas n'a pas été testé sur un vrai compte de production, pour ne pas y créer de compte : la bêta terminée (402). Ce cas affiche maintenant son propre message.

**Messages ajoutés**, selon la cause :

- « Le serveur Selio ne répond pas » ;
- « Votre session Selio a expiré : reconnectez-vous » ;
- « Le serveur Selio n'est pas à jour » ;
- « Trop de tentatives » ;
- « Votre rôle ne permet pas… » ;
- « Extension trop ancienne : mettez-la à jour » ;
- « L'extension ne répond pas : rechargez la page ».

**Repli manuel remis en place.** Sur le site, « Relier avec un jeton (secours) » crée un jeton et l'affiche une seule fois. Dans les Options de l'extension, une section du même nom permet de le coller.

**Écran d'état des Options.** Il montre :

- le compte Selio : connecté ou non, et le nom de l'organisation ;
- le compte Vinted : relié ou non, avec le @pseudo ;
- la version ;
- les boutons « Ouvrir Selio » et « Dissocier ».

**Tests de bout en bout (Chromium), qui passent tous :**

- `apps/extension/scripts/check-pairing.mjs`, contre une API simulée :
  - liaison automatique ;
  - origine non déclarée refusée ;
  - Dissocier ;
  - repli par jeton dans les Options.
- `apps/extension/scripts/check-pairing-real.mjs`, contre la **vraie API** et le vrai site :
  - inscription, puis liaison automatique ;
  - panne simulée (404), avec le message clair ;
  - jeton de secours créé sur le site, collé dans les Options, extension reliée.

## 2. Captures avant et après

Elles sont dans `livraison/captures-extension-2.0.0/avant/` et `…/apres/` :

| Fichiers | Écran |
|---|---|
| 00 | Démarrage du site |
| 01 et 04 | Popup |
| 02 et 05 | Options |
| 03 et 06 | Bouton flottant sur Vinted |
| 07 | Panneau et dock du dressing |
| 07b | Après « Relier @pseudo » |
| 09 | Page d'une annonce |

Ce qui change :

- **Logo** : le vrai logo Selio partout, à la place de l'ancien logo orange (icônes 16, 32, 48 et 128, popup, Options, bouton flottant, en-tête du panneau, dock).
- **Bouton flottant** : logo blanc sur pastille violette, point vert ou rouge, bulle d'aide au survol.
- **Icônes** : une seule famille, en tracés lucide de 18 px.
- **Panneau** : bouton de fermeture en icône.
- **Liaison du compte Vinted** : le bouton dit « Relier @pseudo », avec le rappel « un compte Vinted par profil Chrome ».

## 3. Fonction par fonction

| Fonction | État | Détail |
|---|---|---|
| Liaison automatique extension ↔ Selio | **Marche** | Testée de bout en bout, aussi avec le zip du Store en conditions de production. |
| Repli par jeton | **Marche** | Testé de bout en bout contre la vraie API. |
| Écran d'état (Options) | **Marche** | |
| Bouton flottant et pastille verte ou rouge | **Marche** | Sur les pages de test. |
| Détection du membre connecté et « Relier @pseudo » | **À moitié** | Marche sur les pages de test du dépôt. Les vraies pages enregistrées (SingleFile) n'étaient pas dans cette session, donc rien n'est vérifié sur le vrai Vinted. |
| Dressing : mode sélection, dock, récapitulatif | **À moitié** | Cases visibles seulement en mode sélection, dock et récapitulatif fonctionnent. Les cartes du vrai dressing restent à vérifier sur la vraie page. |
| Republier | **À moitié** | Il existe un vrai exécuteur : publication sur `/items/new`, puis suppression de l'ancienne annonce, par l'automatisation complète, onglet Vinted ouvert. Il faut que l'automatisation complète soit active, et le remplissage des photos reste à confirmer sur le vrai Vinted. |
| Planifier | **À moitié** | La date est enregistrée et la tâche attend la prochaine ouverture de Vinted. Même réserve que pour Republier. |
| Enregistrer (vers le stock Selio) | **Marche** | |
| Transposer | **À moitié** | Brouillon et pré-remplissage de la page « Vendre ». Les photos sont à rajouter à la main. |
| Messagerie et réponses automatiques | **À moitié** | Lecteurs testés sur pages de test seulement. Il manque une vraie conversation ouverte. |
| Messages aux favoris | **À moitié** | Il manque une vraie page de notifications avec un « a ajouté à ses favoris ». |
| Bordereaux | **À moitié** | Ouverture des liens Vinted. Le PDF unique (A4 ou 100 × 150) n'est pas fait, et il manque la vraie page `/my_orders`. |
| Référence d'achat `#A12`, taille hors guide (P2) | **Bientôt** | |
| Aide | **Marche** | Guides réécrits ou ajoutés : installer depuis le Store, relier avec un jeton, un profil Chrome par boutique, republier depuis le dressing, « dois-je laisser mon ordinateur allumé ? », dépannage (bulle absente, pastille rouge, CAPTCHA), mise à jour de l'extension. |

## 4. Pages Vinted à fournir

Le dossier `vinted-pages/` d'une session précédente n'existe plus. Il faut renvoyer ces pages, enregistrées avec SingleFile, compte connecté :

- `profil-dressing.html`, `annonce.html`, `messagerie.html`, `vendre.html` et les 3 pages `aide-*.html` ;
- **nouvelles** :
  - une conversation ouverte ;
  - les notifications avec un « a ajouté à ses favoris » ;
  - `/my_orders` (commandes à expédier) ;
  - une recherche du catalogue.

Quand elles arriveront : relevé de la vraie structure, correction des lecteurs, puis pages de test anonymisées dans le dépôt. Les fichiers d'origine ne seront jamais committés.

## 5. Zip du Store

`apps/extension/release/selio-extension-2.0.0.zip`, 89 fichiers, 1,36 Mo. Son SHA-256 est dans le fichier `.sha256` à côté.

Il a été construit avec la commande du prompt. Il n'est pas versionné : le dossier `release/` est ignoré par git. Pour le reconstruire :

```bash
cd apps/extension && VITE_DEFAULT_API_BASE_URL=https://seliovprod.netlify.app EXTENSION_API_ORIGIN=https://seliovprod.netlify.app EXTENSION_SITE_ORIGIN=https://seliovprod.netlify.app pnpm store:pack
```

Pour le publier : tableau de bord du Chrome Web Store, « Paquet », « Importer un nouveau paquet », puis « Envoyer pour examen ». Les permissions ne changent pas (storage, activeTab, alarms, Vinted et le site Selio), donc Chrome ne redemandera pas l'accord aux utilisateurs.

## 6. Mise à jour du PC

L'API change seulement par le préfixe des jetons. Il n'y a ni migration ni nouvelle variable. Sur le PC :

```bash
git pull
```

```bash
docker compose -f deploy/docker-compose.prod.yml up -d --build api worker
```

```bash
curl -s https://seliovprod.netlify.app/api/health
```

Le site Netlify se reconstruit seul au push sur `main` : encart d'erreur, repli par jeton et aide.
