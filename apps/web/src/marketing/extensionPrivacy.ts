/**
 * Politique de confidentialité de l'extension Selio (page /extension/confidentialite,
 * adresse à donner au Chrome Web Store). Même texte que
 * apps/extension/store/privacy-policy.md : seo.test.ts vérifie que chaque phrase
 * ci-dessous s'y retrouve. Décrit ce que fait le code de apps/extension (messages.ts,
 * service-worker.ts), rien de plus. Version provisoire, définitive après l'avocat.
 */
export const EXTENSION_PRIVACY_UPDATED = "20 décembre 2026";

export const EXTENSION_PRIVACY: readonly { h: string; p: string[] }[] = [
  {
    h: "En bref",
    p: [
      "L'extension Selio lit la page Vinted que vous avez ouverte et n'envoie des données à Selio que lorsque vous cliquez sur une action du panneau Selio (capturer un article, voir les comparables, voir les règles de prix, préparer une réponse), ou, sur VOTRE dressing et vos commandes, pour les outils décrits plus bas (dressing intelligent, sauvegarde du dressing, bordereaux). Naviguer sur les annonces des autres membres n'envoie rien.",
      "Elle ne lit ni ne stocke votre mot de passe, vos cookies ou votre session Vinted, et ne suit pas votre navigation.",
    ],
  },
  {
    h: "Ce que l'extension lit",
    p: [
      "Sur une page article de vinted.fr, vinted.be ou vinted.com : le titre, la marque, la taille, l'état, le prix, la description, l'adresse des photos, la référence de l'annonce et le pseudo affiché du vendeur.",
      "Sur une page conversation : les 30 derniers messages au plus, le pseudo de l'acheteur, le titre et le prix de l'article concerné.",
      "Sur les autres sites, l'extension ne lit rien : son script ne s'exécute que sur vinted.fr, vinted.be et vinted.com.",
    ],
  },
  {
    h: "Ce qui est envoyé à Selio, et quand",
    p: [
      "Capturer un article : les champs de l'article listés ci-dessus et le prix d'achat que vous saisissez, pour créer l'article dans votre stock.",
      "Préparer une réponse : les 30 derniers messages au plus de la conversation (texte, sens et heure), le pseudo de l'acheteur, le titre et le prix affiché de l'article, l'adresse et la référence de la conversation, la référence de l'article quand elle figure dans l'adresse, si le champ de réponse a été trouvé et la version de l'adaptateur de page, pour rédiger un brouillon selon vos règles de prix. Le brouillon est inséré dans le champ de réponse ; c'est vous qui cliquez sur Envoyer.",
      "Voir les comparables (bouton du panneau, sur une page article) : le titre, la marque, la taille, l'état et le prix de l'article, rien d'autre. Rien n'est enregistré.",
      "Voir les règles de prix (bouton du panneau, sur une page conversation) : la référence de l'article quand elle figure dans l'adresse, son prix affiché et le montant de l'offre détectée dans le dernier message de l'acheteur, pour afficher votre prix plancher et vos règles. Rien n'est enregistré.",
      "Automatisation complète dans ce navigateur (désactivée par défaut, seulement si vous l'activez dans les options après avoir accepté le texte d'accord dans Selio) : à intervalles réguliers, l'extension ouvre, dans une fenêtre réservée à Selio, votre messagerie Vinted et les conversations qui ont de nouveaux messages, et envoie à Selio, pour chacune, les 50 derniers messages au plus (texte, sens, heure), le pseudo de l'acheteur et la référence de la conversation, ou, si la page n'est pas reconnue, un diagnostic fait de comptes et de noms de structure (jamais de texte). Elle envoie aussi les réponses automatiques décidées par Selio dans la conversation concernée, puis referme l'onglet. Chaque action est inscrite dans votre journal Selio.",
      "Association automatique (version 0.3.0) : sur le site Selio seulement, l'extension reçoit de l'application, où vous êtes connecté, le jeton qui la relie à votre organisation ; elle n'y lit rien d'autre.",
      "Relier votre compte Vinted (« Relier @votre_pseudo », au clic) : votre pseudo et votre numéro de membre Vinted, lus sur la page déjà affichée, et le domaine Vinted.",
      "Outils sur Vinted (version 0.3.0, toujours au clic) : « Relancer » un favori envoie le pseudo du membre, son numéro et la référence et le titre de l'article ; « Transposer vers un autre compte » et « Enregistrer les modifications de l'annonce » envoient le titre, la description, le prix, la marque, la taille, l'état (et pour le transfert les adresses des photos) de VOTRE annonce ; « Afficher Selio sous mes annonces » envoie les références des annonces affichées sur votre dressing ; « Republier », « Hausse » ou « Baisse de prix » et « Planifier » envoient la référence de l'annonce, l'action, le pourcentage et la date choisis. Les bordereaux s'ouvrent dans un onglet sans rien envoyer à Selio. Les photos ne sont pas copiées.",
      "Dressing intelligent et sauvegarde (version 3.0, automatiques sur VOTRE compte relié) : quand vous ouvrez votre propre dressing, l'extension envoie les références des annonces affichées pour afficher leur score et leur état Selio. Si la sauvegarde automatique est activée dans Selio, elle lit au plus toutes les 10 minutes la liste de VOS annonces auprès de Vinted, avec votre session déjà ouverte dans ce navigateur (jamais copiée ni envoyée), et envoie pour chacune la référence, le titre, le prix, la marque, la taille, l'état et l'adresse de ses photos (12 au plus). « Sauvegarder tout le dressing » fait la même chose au clic. Bordereaux : sur la page de vos commandes, l'extension demande à Vinted les adresses des bordereaux déjà disponibles de VOS ventes et les ouvre dans un onglet ; elle n'en commande jamais et n'envoie rien à Selio. Messagerie de Vinted : pour lire vos conversations et envoyer une réponse, l'extension reprend, comme le site de Vinted lui-même, le jeton de sécurité de la page et l'identifiant anonyme du navigateur ; ces deux valeurs ne vont qu'à Vinted, jamais à Selio.",
      "Les données partent uniquement vers l'adresse de l'API Selio fixée à la construction de l'extension (ou que vous avez autorisée en l'associant à la main), par une connexion chiffrée, avec un jeton propre à votre organisation.",
    ],
  },
  {
    h: "Ce qui reste dans votre navigateur",
    p: [
      "Le jeton d'association, l'adresse de l'API, le nom de votre organisation et l'historique des diagnostics de compatibilité (adresse de la page, champs reconnus ou manquants) restent dans le stockage de l'extension.",
      "Le jeton expire après 90 jours et se révoque depuis Selio ; « Dissocier » dans les options efface ce stockage.",
    ],
  },
  {
    h: "Ce que l'extension ne fait jamais",
    p: [
      "Elle ne collecte ni mot de passe, ni cookie, ni session, ni historique de navigation.",
      "Elle ne contourne aucun CAPTCHA. Sans l'automatisation complète, elle n'envoie aucun message et ne clique sur rien à votre place ; avec elle (activée par vous), elle n'envoie que les réponses décidées par Selio, et s'arrête au premier CAPTCHA ou avertissement de Vinted.",
      "Elle ne charge aucun code distant : tout son code est inclus dans le paquet publié.",
      "Les données ne sont ni vendues, ni utilisées pour de la publicité, ni transmises à des tiers, hors de l'hébergement du service Selio.",
    ],
  },
  {
    h: "Conservation et droits",
    p: [
      "Les données envoyées à Selio sont conservées selon les durées réglées par votre organisation (Paramètres › Données) et supprimées avec elle.",
      "Vous pouvez demander l'accès, la rectification, l'export ou l'effacement de vos données. Contact : [adresse à compléter].",
    ],
  },
];
