# Justifications pour le Chrome Web Store — onglet « Confidentialité »

Réponses à coller dans l'onglet « Pratiques de confidentialité » du tableau de bord. Chaque permission du manifeste a sa justification ici ; `scripts/pack-lib.mjs` refuse toute permission absente de `ALLOWED_PERMISSIONS`, et `test/pack.test.ts` vérifie que chaque permission, chaque domaine du script de contenu et chaque autorisation facultative est cité dans ce fichier.

## Objectif unique (single purpose)

Aider un revendeur, depuis la page Vinted qu'il a ouverte, à capturer un article vers son stock Selio, à voir les prix comparables et ses règles de prix, et à préparer une réponse conforme à ces règles, avec sa confirmation avant chaque action. Rien n'est envoyé à Selio sans un clic sur un bouton du panneau.

**Automatisation complète (version 0.2.0, désactivée par défaut)** : si l'utilisateur l'active lui-même dans les options (après avoir accepté le texte d'accord dans Selio), l'extension lit sa messagerie Vinted et envoie les réponses automatiques décidées par Selio, depuis son navigateur ouvert, dans un onglet en arrière-plan qu'elle ouvre puis referme. Chaque action est inscrite dans le journal de Selio ; au premier CAPTCHA ou avertissement de Vinted, tout s'arrête.

## Permissions

| Permission | Pourquoi | Ce qui n'est pas fait |
|---|---|---|
| `storage` | Garder dans l'extension le jeton d'association à Selio, l'adresse de l'API, le nom de l'organisation et l'historique des diagnostics. | Aucune donnée de navigation, aucun cookie, aucun mot de passe. |
| `activeTab` | Quand l'utilisateur ouvre le popup, savoir si l'onglet actif est une page Vinted prise en charge et y lancer le diagnostic ou ouvrir le panneau. | Pas d'accès aux autres onglets ; pas de permission `tabs`. |
| `alarms` | Automatisation complète (désactivée par défaut) : se réveiller à l'heure indiquée par le serveur Selio pour demander la prochaine action, sans processus permanent. | Aucun réveil tant que l'utilisateur n'a pas activé l'automatisation complète ; aucun accès aux cookies ni à l'historique. |
| `scripting` | Liaison au compte Selio : à l'installation ou à la mise à jour, relancer le petit script de liaison dans les onglets du site Selio déjà ouverts (Chrome ne le fait pas tout seul). | Utilisé seulement sur le site Selio déclaré dans le manifeste ; jamais sur d'autres sites, aucun code distant. |

## Domaines du script de contenu

| Domaine | Pourquoi |
|---|---|
| `https://www.vinted.fr/*` | Lire la page article ou conversation que l'utilisateur a ouverte et afficher le panneau Selio. |
| `https://www.vinted.be/*` | Idem, site belge. |
| `https://www.vinted.com/*` | Idem, site international. |

Le script de contenu ne s'exécute que dans le cadre principal (`all_frames: false`), à la fin du chargement.

### Script du site Selio (`selio-site.js`, version 0.3.0)

| Domaine | Pourquoi |
|---|---|
| L'origine HTTPS du site Selio, fixée au build (`EXTENSION_SITE_ORIGIN`, ou `VITE_SELIO_SITE_URL` pour le zip servi par le site) | Association automatique : sur le site Selio seulement, le script signale la présence de l'extension et transmet au service worker le jeton que l'application connectée lui remet (`window.postMessage` restreint à l'origine du site). Il ne lit rien d'autre de la page. |
| `http://localhost/*`, `http://127.0.0.1/*` | Développement seulement : **retirés du paquet publié** et du zip servi par un site HTTPS. |

## Accès déclaré (host_permissions, version 0.3.0)

| Valeur | Pourquoi |
|---|---|
| L'origine HTTPS exacte de l'API Selio (`EXTENSION_API_ORIGIN`, ou `VITE_DEFAULT_API_BASE_URL` pour le zip du site) | Joindre l'API Selio sans demander d'autorisation au moment de l'association automatique (connue d'avance, une seule origine précise, jamais de joker). `pack-lib.mjs` refuse toute autre valeur. |
| `http://127.0.0.1/*`, `http://localhost/*` | Développement seulement : retirées du paquet publié. |
| `https://api.vinted.fr|be|com/*` | Liste des ventes à expédier (passerelle des commandes de Vinted, session déjà ouverte), pour les bordereaux. |
| `https://svc-shipping-labels.s3.eu-central-1.amazonaws.com/*`, `https://*.backblazeb2.com/*`, `https://*.vinted.net/*` | Lecture des fichiers des bordereaux (PDF ou image) donnés par Vinted, réunis en un seul document à imprimer sur l'ordinateur. Rien n'est envoyé à Selio. |

## Autorisation facultative (optional_host_permissions)

| Valeur | Pourquoi |
|---|---|
| `https://*/*` (version actuelle) ou l'origine exacte de l'API Selio (`EXTENSION_API_ORIGIN`) | Joindre l'API Selio de l'utilisateur. L'autorisation est demandée **au moment de l'association**, pour la seule origine saisie (`chrome.permissions.request({ origins: [origine] })`) ; rien n'est accordé à l'installation. |

Les origines `http://127.0.0.1/*` et `http://localhost/*` du manifeste de développement sont **retirées du paquet publié** par `pnpm extension:pack`. Dès que l'adresse de production est connue, fixer `EXTENSION_API_ORIGIN=https://api.<domaine>` et `EXTENSION_SITE_ORIGIN=https://<site>` : l'accès se réduit alors à cette seule origine d'API, le script d'association au seul site Selio. L'autorisation facultative ne sert plus qu'au secours « Avancé — relier avec un jeton » des options.

## Code distant

Non. Tout le code est dans le paquet (politique `script-src 'self'; object-src 'none'; base-uri 'none'`) ; aucune page, aucun script ni aucune donnée exécutable n'est chargé depuis un serveur.

## Données collectées (cases à cocher)

| Catégorie du formulaire | Cochée | Détail |
|---|---|---|
| Informations permettant d'identifier une personne | Oui | Pseudo du vendeur affiché sur une page article capturée ; pseudo de l'acheteur d'une conversation (avec le titre et le prix de l'article, l'adresse et la référence de la conversation) quand l'utilisateur demande un brouillon. Toujours au clic, jamais à l'ouverture du panneau ni à la navigation. |
| Communications personnelles | Oui | Les 30 derniers messages au plus d'une conversation, envoyés quand l'utilisateur demande un brouillon de réponse. |
| Informations d'authentification | Oui | Le jeton d'association Selio, gardé dans le stockage de l'extension (jamais un mot de passe Vinted). |
| Contenu du site Web | Oui | Titre, marque, taille, état, prix, description et adresse des photos de l'article capturé ; titre, marque, taille, état et prix pour « Voir les comparables » (rien d'enregistré) ; référence de l'article, prix affiché et offre détectée pour « Règles de prix » (rien d'enregistré). Chaque envoi suit un clic sur un bouton du panneau Selio. |
| Historique de navigation, activité de l'utilisateur, localisation, informations financières ou de santé | Non | — |

## Engagements (certifications)

- Les données ne sont ni vendues ni transférées à des tiers, hors des cas permis (hébergement du service Selio).
- Elles ne servent à rien d'autre que l'objectif unique ci-dessus.
- Elles ne servent pas à évaluer la solvabilité ni à accorder un prêt.

## Indépendance

Selio est indépendant de Vinted et n'est ni affilié, ni approuvé, ni sponsorisé par Vinted.
