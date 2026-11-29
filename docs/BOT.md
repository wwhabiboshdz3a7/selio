# Selio Bot

**Selio Bot est la quatrième filiale de Selio : la recherche et l'achat d'articles.** Recherches automatisées selon vos critères, surveillance des annonces, alertes, bonnes affaires avec un score d'intérêt sur 100, estimation du prix de revente et du potentiel de marge, limites de dépenses, historique des achats, et deux modes d'achat : l'**achat rapide** validé en 1 clic (achat assisté) et l'**achat automatique** (anciennement « Radar Auto »). Selio Track analyse le marché et identifie ; Selio Bot acquiert. « Radar » n'est plus présenté comme un produit : ses écrans sont ceux de Selio Bot.

Les **automatisations du compte** (négociation par IA, relances 24 h, republication, réponses aux messages, messages aux favoris, après-vente) ne sont **pas** dans Selio Bot : elles sont dans **Selio Manager › Automatisation** (`/app/automatisation`), avec leur tableau d'état et le bouton « Arrêter toutes les automatisations ». Ce document décrit ce que fait le code au 17 novembre 2026.

> **État.** Construit et testé (domaine, cœur, API, worker, pages en démonstration). Selio Cloud est **fermé par défaut** (`CLOUD_ENABLED=false`) ; l'achat automatique reste derrière ses **deux verrous** (`RADAR_AUTO_ENABLED=false`, `RADAR_REAL_PURCHASE=false`). **Avis de l'avocat favorable (26 novembre 2026, [DECISIONS.md](DECISIONS.md) D62)** : ouverture progressive par la configuration du PC de production (Cloud sur un compte de test de l'équipe d'abord ; achat automatique en essai à blanc, réservé aux organisations de `RADAR_AUTO_ORG_IDS` ; achat réel après test), garde-fous inchangés. Les écrans suivent l'état réel des verrous : fermés, ils disent « en cours d'ouverture » ou « ouverture progressive », jamais « validation juridique attendue ».

## Les écrans de Selio Bot

| Adresse | Écran | Notes |
|---|---|---|
| `/bot` | Accueil « Selio Bot : recherche et achat d'articles » | Recherches actives, bonnes affaires notées sur 100 (revente estimée, marge potentielle), alertes (réglées dans Paramètres › Notifications), limites de dépenses (budget par jour, max par achat, dépensé aujourd'hui), les deux modes d'achat et les deux verrous du serveur, historique des achats |
| `/app/radar` | Recherches et bonnes affaires | Adresse historique gardée (alertes sur le téléphone, journal) ; appartient à l'espace Bot (`SPACE_PREFIXES`, `apps/web/src/app/spaces/paths.ts`) |
| `/app/radar/affaires/:id` | Une affaire (« 1 clic ») | idem |
| `/app/purchase` | À valider (achat rapide) et historique | idem |
| `/bot/achat-auto` | Achat automatique : modes, verrous, réglages, achats | Réglages repris de l'ancien Radar Auto (`AutoBuyBody`) |
| `/app/auto-buy`, `/app/radar/achats/:id` | Achats automatiques, validation 3-D Secure | Adresses gardées, espace Bot |

Les anciennes adresses des automatisations de compte (`/bot/negociation`, `/bot/relance`, `/bot/republication`, `/bot/reponses`, `/bot/favoris`, `/bot/apres-vente`) redirigent vers leur page dans Selio Manager (`/app/automatisation/...`).

## Automatisations du compte (Selio Manager)

Le tableau d'état (ci-dessous « bots », nom technique gardé dans le code et l'API) est en tête de `/app/automatisation`. Les données viennent toujours de `GET /api/bot` (`packages/core/src/services/bot.ts`, `describeBots` dans `packages/domain/src/bot.ts`) ; les routes n'ont pas été renommées. L'achat automatique y figure techniquement (`auto_buy`), mais l'écran du Manager ne le montre pas : il est dans Selio Bot. Relances et republication, sans page de réglages à elles, ont une page d'état : `/app/automatisation/relances` et `/app/automatisation/republication`.

## Où tourne une automatisation

| Lieu | Quand | Limites |
|---|---|---|
| **Selio Cloud** | Forfait qui le comprend (Agence, option Pro), Cloud ouvert sur le serveur, accord accepté, au moins un compte actif avec sa session | Actions légères seulement (répondre, relancer), de 8 h à 23 h, au rythme humain, plafonds du forfait ; voir [CLOUD.md](CLOUD.md) |
| **Extension** | À défaut de Cloud, ordinateur allumé et Vinted ouvert | Les tâches « navigateur » sont remises à l'extension (mention **IV** de BUILD_STATUS : l'exécution automatique par l'extension reste à valider) |
| **Serveur Selio** | Calculs et brouillons (décision de négociation, baisse de prix dans Selio, relance Pro en brouillon) | Rien n'est écrit sur Vinted depuis le serveur |

## Les automatisations (identifiants techniques des « bots »)

| Bot | S'appuie sur | Où | État possible |
|---|---|---|---|
| Négociation | règle `auto_negotiate`, planchers et paliers (`/app/automatisation/negociation`) | décision serveur, envoi par l'extension (le Cloud ne négocie pas) | allumé, arrêté |
| Relance 24 h | règles `follow_up_24h`, `follow_up_no_reply`, quota `followUp24h` | Cloud en Agence, brouillons à valider en Pro | allumé, arrêté, en attente de Selio Cloud, indisponible sur ce forfait (Accès de base, Starter) |
| Republication | règles `relist_stale`, `price_drop_stale`, dressing | extension (la republication par le Cloud est une action lourde, fermée) | allumé, arrêté |
| Réponses aux messages | règles `reply_on_new_message`, `keyword_situation` | Cloud si prêt, sinon extension | allumé, arrêté |
| Favoris | réglages `favorites` et règles pures `decideFavoriteMessage` (D66 : favoris regardés toutes les 5 min, 3 au moins ; 2 messages au plus par acheteur sur 24 h ; jamais si une conversation existe déjà sur l'article ; offre jamais à plus de 40 % sous le prix affiché ni sous le plancher ; délais doublés après un avertissement de Vinted) | — | **bientôt** : Selio ne lit pas encore les mises en favori, aucun message n'est envoyé |
| Achat automatique (Selio Bot) | achat automatique et achat rapide (`/bot/achat-auto`) | Cloud (compte Achat) | allumé, arrêté, verrouillé, en attente de Selio Cloud |
| Après-vente | règle `post_sale_message` | extension | allumé, arrêté |

Chaque bot affiche son état et pourquoi, où il tourne, la limite du forfait, ses règles (allumer ou arrêter ; horaires et limites dans le journal des tâches), des liens vers ses réglages existants et ses **cinq dernières actions** (journal des tâches, demandes d'achat de Radar Auto). La logique est une fonction pure, `describeBots` (`packages/domain/src/bot.ts`), partagée par le serveur et la démonstration.

## Achat rapide et achat automatique (Selio Bot)

Deux façons d'acheter, côte à côte :

- **Achat rapide (achat assisté)** : toujours disponible. Les affaires notées 75/100 ou plus arrivent dans « À valider » ; le revendeur **valide chaque achat en 1 clic**.
- **Achat automatique (anciennement Radar Auto)** : note minimale, budget max par jour, prix max par article, porte-monnaie Vinted, 3-D Secure validé par le client. Derrière **deux verrous du serveur**, visibles et expliqués : `RADAR_AUTO_ENABLED` (Radar Auto n'évalue rien sans lui, comptes de l'équipe seulement sur l'adresse partagée) et `RADAR_REAL_PURCHASE` (sans lui, arrêt avant le bouton de paiement, achat « simulé »). Puis les verrous de l'organisation (réglage, compte Achat dans le Cloud, accord). Verrou serveur fermé, Selio Bot dit (`BOT_AUTO_BUY_LOCKED_TEXT`) : « L'achat automatique est en cours d'ouverture, progressivement ; en attendant, l'achat rapide vous propose chaque affaire à valider en 1 clic. » Verrou ouvert, seuls les verrous de l'organisation et les garde-fous réels (limites de dépenses, porte-monnaie, 3-D Secure, essai à blanc tant que `RADAR_REAL_PURCHASE=false`) sont affichés.

Les réglages sont ceux de Radar Auto (`AutoBuyBody`, repris tels quels), modifiables par le titulaire seulement quand le verrou serveur est ouvert. Détail : [RADAR.md §6](RADAR.md).

## « Arrêter toutes les automatisations » (coupe-circuit de l'organisation)

- Bouton dans Selio Manager › Automatisation. `POST /api/bot/stop` et `POST /api/bot/resume` (routes gardées) : **titulaire et administrateur** (`automations.write`) ; l'exécuteur et la lecture seule voient l'état (`GET /api/bot`, `automations.read`) ; le contributeur photos n'y a pas accès.
- C'est **le même interrupteur** que l'arrêt global des automatisations (`automation_state.global_paused`) : aucune migration. Audit `bot.stopped` / `bot.resumed`, et une ligne dans le journal d'activité de Selio Manager (`recordActivity`, verbe `bot.action`, « a arrêté toutes les automatisations »). Il coupe aussi la lecture en direct et l'achat automatique de Selio Bot ; l'achat rapide reste possible (c'est le revendeur qui agit).
- Respecté **avant chaque action automatique** : passage des règles (`automationTick`, `gateRule`), file des tâches serveur (`processDueJobs`, ajouté), file de l'extension (`GET /api/ext/jobs` rend une liste vide, ajouté), planificateur Selio Cloud (`planAccountRun`, puis relecture sous verrou), lecture en direct de Radar, Radar Auto (`autoGateTx`). Les tâches en file attendent la reprise ; une action déjà commencée se termine. Une validation faite à la main par le revendeur reste possible (c'est lui qui agit), sauf par le Cloud, qui reste coupé.

## Ce qu'aucune automatisation ni Selio Bot ne fait

Contourner un CAPTCHA ou une protection anti-robot (arrêt au premier signal, rien n'est retenté), garder un mot de passe Vinted, collecter des cookies hors de la session filtrée du compte, ouvrir Selio Cloud ou l'achat réel par défaut.

## Recherches : gestion de 300 recherches et plus, export et import (28 novembre 2026)

- **Écran `/bot/recherches`** (« Gérer les recherches », menu de Selio Bot, lien depuis l'accueil et depuis `/app/radar`) : recherche (nom, marque, mot-clé, taille), puces (Toutes, Actives, En pause, En direct, Arrêtées par Selio), tri (plus récentes, nom, prix max, dernière lecture), pagination par 50, sélection (« Tout sélectionner » porte sur toute la liste filtrée) et **actions groupées** : activer, mettre en pause, dupliquer, supprimer (confirmation). Nom, prix maximal et activation se modifient **sur place** ; le reste dans la fenêtre « Modifier ». La liste latérale de `/app/radar` a une recherche et s'affiche par tranches de 30.
- **Exporter** : JSON complet et réimportable (`format: "selio.filters"`, version 1 : recherches + paramètres du bot : alertes, heures calmes, pages par minute, limites de l'achat automatique) ou CSV pour un tableur (formules neutralisées par `toCsv`, listes séparées par « | », montants en euros, adresse Vinted indicative). **Jamais exportés** : identifiants, compte Achat lu, priorité, activation de l'achat automatique.
- **Importer** (JSON de Selio, CSV ou JSON d'un tableur ou d'un autre outil : colonnes nom, url, mots-clés, marques, tailles, catégories, états, prix min / max, actif, budget, marge…) : **aperçu** (filtres reconnus, prêts, doublons — critères identiques à une recherche existante ou à une ligne plus haut —, erreurs et avertissements ligne par ligne), puis **confirmation** qui relit le fichier côté serveur et crée tout dans une transaction. Une adresse de recherche Vinted (`https://www.vinted.fr/catalog?search_text=…&price_to=…`) est convertie par `parseSearchUrl` (connecteur, à côté de `buildSearchUrl`) en mots-clés et prix maximum ; les identifiants numériques de Vinted (marques, tailles, états, catégories) et le prix minimum ne sont pas repris, et la ligne le dit. Les paramètres du bot ne s'appliquent que si la case est cochée ; un import **n'active jamais** l'achat automatique et les limites de l'achat automatique demandent le titulaire.
- Limites techniques : fichier de 2 Mo, 1 000 lignes lues, 1 000 éléments par action groupée. **Aucune limite de recherches Selio Bot dans les offres** (le code n'en a jamais eu) ; en direct, toutes les recherches se partagent le plafond de pages par minute de l'organisation (10 par défaut, 60 au plus) : 300 recherches en direct à 10 pages par minute sont relues environ toutes les 30 min, pas toutes les 60 s.
- API : `GET /api/filters/export?scope=bot|track|all&format=json|csv`, `POST /api/filters/import/preview`, `POST /api/filters/import`, `POST /api/radar/searches/bulk` (`{ action, ids }`). Audit : `filters.exported`, `filters.imported`, `radar.searches_bulk`. RLS de l'organisation comme le reste ; rôles : écriture `radar.write` (titulaire, administrateur, exécuteur).

## Reste à faire

- Messages aux favoris (Selio Manager) : lire les mises en favori (connecteur à construire et à valider) et brancher `decideFavoriteMessage` (règles et valeurs prêtes, D66).
- Exécution automatique des tâches « navigateur » par l'extension (aujourd'hui : brouillons et insertion à la main).
- Ouverture de Selio Cloud et de l'achat automatique : avis de l'avocat favorable (26 novembre 2026) ; ouverture progressive sur le PC de production selon TUTORIELS.md §17 à §19.
- Textes encore marqués « Radar Auto » côté serveur (notifications de `packages/core/src/services/alerts.ts`, messages d'erreur et verrous de `packages/core/src/services/radar.ts`) : à renommer « achat automatique » / « Selio Bot » avec leurs tests d'API.
