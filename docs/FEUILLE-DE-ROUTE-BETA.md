# Feuille de route de la bêta (retours d'Ibrahim du 1er décembre 2026)

Statut : ✅ fait · 🔧 en cours · ⏳ à faire. Ordre = priorité.

## P0 — ce qui bloque la bêta

- ⏳ **Studio, mode rapide, chatbot trop lents / « serveurs ne répondent pas »** : diagnostic sur la machine (charge d'Ollama, mémoire de la carte, modèles chargés). Accélérations déjà livrées : modèle gardé chargé, réflexion coupée, 4 photos, arrière-plan.
- ⏳ **Changer de modèle d'IA à distance** : écran Selio Admin › IA (choisir le modèle, le télécharger sur la machine par l'API d'Ollama, basculer), sans accès physique au PC.
- ✅ **Studio : changer la 2ᵉ et la 3ᵉ photo ne marche pas** ; trier les photos par glisser / balayer ; choisir la couverture d'un geste (téléphone compris).
- ✅ **Bêta : tous les bêta-testeurs en offre Agence** (tout débloqué) ; Ibrahim en administrateur (`OPERATOR_EMAILS` sur la machine).
- ✅ Bot de l'extension 24h/24 (mode « à fond » : aucune heure active). ⏳ Selio Cloud : `CLOUD_ACTIVE_HOURS=0-24` dans `deploy/.env` et textes « 8 h – 23 h » à retirer.
- ✅ Retirés tant qu'ils ne marchent pas : boutiques clientes, facturation des clients, synchronisation du stock, jetons de l'extension.

## P1 — gestion de stock intelligente et dressing

- ⏳ Choix du **compte Vinted** partout (gestion de stock, négociation, favoris, réponses) : réglages par compte.
- 🔧 Règles de republication **par catégorie présente dans le dressing** (✅ « + » liste d'abord les catégories du dressing ; ⏳ homme / femme) (« + » → liste des catégories réelles, homme / femme) : ex. doudoune 7 j, jean 14 j. Republication préfaite = meilleures variantes analysées.
- ✅ Journal : titre de l'article, catégorie, baisse / hausse en clair (montants et %).
- ✅ Retirer le vocabulaire « cycle de vie » / « supprime et republie » qui embrouille.
- ⏳ Baisses / hausses de prix en lien avec Selio Track.
- ⏳ « Remise en ligne d'un article vendu » : interrupteur, et choix des articles (stock auto, coches).
- ✅ Articles et stock : retirer « sans photo » ; « marge négative / marge positive » (plus « faible / bonne ») avec seuil affiché ; filtres catégories et marques **déjà vendues** ; comptes réels seulement.

## P2 — messagerie, commandes, clients, données

- ✅ Messagerie : **interrupteur « bot actif / je réponds moi-même »** par conversation, à côté du champ de message.
- ✅ Commandes : « Commandes et retours », vue « Retours », **notification à chaque retour** (téléphone + e-mail), article revenu en stock. ⏳ liées au compte Vinted.
- ✅ Clients : meilleurs clients avec leurs noms (podium, tri par chiffre d'affaires), idée de récompense pour les clients fidèles.
- ✅ Messages aux favoris : plusieurs articles aimés → message de **lot** (« une seule livraison pour 2 »), remise de lot, planchers respectés.
- 🔧 **Données** : ✅ **récap hebdomadaire** (carte « Votre semaine » + notification et e-mail le lundi, comparé à la moyenne, taux d'offres acceptées) ; ⏳ favoris envoyés / convertis ; négociations (pourquoi ça n'a pas marché, délai).
- ⏳ Après-vente : interrupteur « générer les bordereaux » ; plus d'étapes sans interrupteur.
- 🔧 Notifications téléphone (PWA) : ✅ messages (récents, une par lecture), ventes, retours, pauses, récap du lundi , annonces publiées (première publication).

## P3 — confiance, comptes, équipe

- 🔧 **État du compte** : ✅ encart par compte (pause, signaux réels de Vinted, rythme ralenti automatiquement, échecs), message rassurant et conseils ; ⏳ baisse de vues (« shadow ban ») : il faut d'abord que l'extension relève les vues des annonces.
- ✅ Accord signé **une seule fois** au début (dans le Démarrage, étape Extension ; redemandé seulement si son texte change).
- ⏳ Comptes : 10 comptes au plus (vente / achat), choix « pris en compte par le Cloud ».
- 🔧 Équipe : ✅ activité par membre sur 7 jours (photos, annonces Studio, articles, messages, commandes) ; ✅ « Lecture seule » plus proposé à l'invitation ; ⏳ temps passé dans Studio.
- ⏳ Boutons « info » qui expliquent chaque fonction.

## P4 — Studio, Track, aide

- ✅ Studio : « prix de vente (facultatif) » au lieu de « prix d'achat » ; comparé au marché (trop haut / trop bas / bon prix).
- ⏳ Track : graphes plus parlants, explications (scans de niche, filtres suivis, recherche par photo, flux des ventes, vendeurs concurrents).
- 🔧 Chatbot : ✅ plus rapide (réponse de l'aide immédiate, l'IA affine) ; ✅ « parler à un conseiller » (demande enregistrée, email à l'équipe : SUPPORT_EMAILS, Selio Admin › Conseiller).
- ✅ **Changelog** à chaque nouvelle fonction (page Nouveautés + entrée de la FAQ), guide, centre d'aide.
- ✅ IA avec accès à internet pour les questions de recherche (Groq : gpt-oss-120b puis modèles de repli quand une limite est atteinte, 3 par jour et par espace en bêta, sources citées ; GROQ_API_KEY sur la machine).
- ⏳ Interface plus « vivante » partout : gras, contrastes, moins de gris sur blanc (relances, favoris, comptes).
