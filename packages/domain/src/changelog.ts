/**
 * Nouveautés de Selio (changelog), de la plus récente à la plus ancienne. Chaque nouveauté dit ce qui change pour le
 * vendeur, comment s'en servir en quelques étapes, et où aller. À compléter à chaque fonction livrée.
 */
export interface ChangelogEntry {
  /** Identifiant stable (ancre /app/nouveautes#id). */
  id: string;
  /** Date de mise en ligne (AAAA-MM-JJ). */
  date: string;
  title: string;
  summary: string;
  /** Mode d'emploi en étapes courtes. */
  steps: string[];
  link?: { label: string; href: string };
  tag: "nouveau" | "amélioré" | "corrigé";
}

export const CHANGELOG: readonly ChangelogEntry[] = [
  {
    id: "relances-claires",
    date: "2026-12-04",
    tag: "amélioré",
    title: "Relances : tout le réglage sur une seule page",
    summary: "La page Relances commence maintenant par l'essentiel : l'interrupteur « Relancer après 24 h sans réponse », le message et un aperçu de la conversation, puis les comptes concernés et les dernières relances. Avant, ce réglage était caché tout au fond de la négociation avancée. La négociation est aussi plus lisible : cartes plus compactes, prix en gras.",
    steps: [
      "Ouvrez Automatisation › Relances.",
      "Allumez « Relancer après 24 h sans réponse », relisez le message, puis « Enregistrer ».",
    ],
    link: { label: "Ouvrir les relances", href: "/app/automatisation/relances" },
  },
  {
    id: "favoris-par-type",
    date: "2026-12-04",
    tag: "nouveau",
    title: "Messages aux favoris : une règle par type d'article",
    summary: "Une doudoune et un t-shirt ne se négocient pas pareil. Pour chaque type de votre dressing (homme et femme séparés), choisissez d'écrire ou non aux favoris, avec une remise et un message propres ; le reste suit le réglage général. La remise ne dépasse jamais 40 % du prix affiché, ni le plancher de l'article.",
    steps: [
      "Ouvrez Automatisation › Messages aux favoris.",
      "Dans « Par type d'article », choisissez un type de votre dressing et touchez « Ajouter une règle ».",
      "Réglez « Écrire » ou « Non », la remise et le message, puis « Enregistrer ».",
    ],
    link: { label: "Messages aux favoris", href: "/app/automatisation/favoris" },
  },
  {
    id: "tutos-video",
    date: "2026-12-04",
    tag: "nouveau",
    title: "Tutoriels en vidéo",
    summary: "Sept tutoriels ont maintenant leur vidéo, tournée dans l'application (démonstration, données fictives) avec les explications à l'écran : tout connecter, créer une annonce avec Studio, régler la gestion de stock, les messages aux favoris par type, les relances, suivre un filtre dans Track et installer Selio sur son téléphone.",
    steps: [
      "Ouvrez l'Aide, catégorie « Tutoriels pas à pas ».",
      "Ouvrez un tutoriel : la vidéo est sous les étapes.",
    ],
    link: { label: "Ouvrir l'aide", href: "/app/help" },
  },
  {
    id: "stock-comptes-concernes",
    date: "2026-12-03",
    tag: "amélioré",
    title: "Gestion de stock : choisissez les comptes Vinted concernés",
    summary: "Dans la gestion de stock intelligente, la carte « Comptes concernés » permet de garder tous vos comptes ou d'en cocher seulement certains. Selio ne republie, ne baisse et ne monte les prix, et ne remet en ligne les articles vendus, que sur ces comptes.",
    steps: [
      "Ouvrez Gestion de stock intelligente.",
      "Dans « Comptes concernés », gardez « Tous mes comptes » ou cochez ceux que vous voulez, puis « Enregistrer ».",
    ],
    link: { label: "Ouvrir la gestion de stock", href: "/app/gestion-stock" },
  },
  {
    id: "comptes-vinted-seulement",
    date: "2026-12-03",
    tag: "amélioré",
    title: "Comptes : Vinted d'abord, les autres plateformes bientôt",
    summary: "La page Comptes se concentre sur vos comptes Vinted. Leboncoin, Etsy, Vestiaire Collective et eBay sont annoncés « Bientôt disponible » : plus d'onglet ni de lien qui ne mènent à rien.",
    steps: ["Ouvrez Comptes : vos comptes Vinted, leur catégorie (Vente, Achat, Perso) et leur état."],
    link: { label: "Voir mes comptes", href: "/app/accounts" },
  },
  {
    id: "comptes-concernes",
    date: "2026-12-03",
    tag: "nouveau",
    title: "Choisir les comptes Vinted concernés, fonction par fonction",
    summary: "Négociation, messages aux favoris et relances : choisissez sur quels comptes Selio agit. Seuls vos comptes Vinted réellement connectés sont proposés ; sans choix, tous vos comptes sont concernés.",
    steps: [
      "Ouvrez Automatisation › Négociation, Messages aux favoris ou Relances.",
      "Dans « Comptes concernés », gardez « Tous mes comptes » ou cochez ceux que vous voulez.",
      "Touchez « Enregistrer » : Selio n'agit plus sur les autres comptes pour cette fonction.",
    ],
    link: { label: "Régler la négociation", href: "/app/automatisation/negociation" },
  },
  {
    id: "track-en-clair",
    date: "2026-12-03",
    tag: "amélioré",
    title: "Selio Track plus parlant",
    summary: "Le tableau de bord de Track montre en gros ce que disent vos filtres sur 30 jours : prix qui montent ou baissent et ventes estimées. Chaque filtre dit en une phrase si c'est le bon moment pour vendre. Chaque outil (filtres, scan de niche, photo, flux des ventes) est expliqué simplement. Vendre sur plusieurs plateformes et l'analyse des vendeurs concurrents sont marqués « Bientôt disponible ».",
    steps: [
      "Ouvrez Selio Track : les chiffres clés sont en haut, le guide « Comprendre Track en 1 minute » en bas.",
      "Ouvrez un filtre : la carte en haut dit s'il faut vendre maintenant ou attendre.",
    ],
    link: { label: "Ouvrir Track", href: "/track" },
  },
  {
    id: "stock-auto-remise-en-ligne",
    date: "2026-12-03",
    tag: "nouveau",
    title: "Stock auto : vos articles vendus remis en ligne tout seuls",
    summary: "Vous revendez souvent le même article ? Répondez Oui à « Remettre en ligne les articles vendus ? », choisissez un compte Vinted et cochez les articles. Dès qu'un article coché se vend, Selio crée le même article et le publie sur le même compte, par l'extension ou Selio Cloud. L'Après-vente montre aussi l'interrupteur des bordereaux automatiques, marqué « Bientôt disponible ».",
    steps: [
      "Ouvrez Automatisation › Stock automatique.",
      "Passez « Remettre en ligne les articles vendus ? » sur Oui.",
      "Choisissez le compte, cochez les articles, puis touchez « Enregistrer ».",
    ],
    link: { label: "Ouvrir le stock automatique", href: "/app/automatisation/stock" },
  },
  {
    id: "dressing-filtres-analyse",
    date: "2026-12-03",
    tag: "amélioré",
    title: "Articles & stock : filtres plus clairs et analyse de la boutique",
    summary: "Les filtres suivent maintenant ce que vous faites : Actifs, Stock, Réservés, Vendus, Archivés et Achats (articles achetés avec Selio). La marge se filtre en Marge positive ou Marge négative. Catégories et marques ne proposent que ce que vous avez vendu ou avez dans votre dressing. Le Dressing affiche en tête l'analyse de votre boutique sur 30 jours : ventes, chiffre d'affaires, délai de vente et catégorie qui vend le plus.",
    steps: [
      "Ouvrez Dressing intelligent : l'analyse de la boutique est en haut.",
      "Dans Articles & stock, choisissez un onglet ou touchez « Achats ».",
    ],
    link: { label: "Ouvrir le dressing", href: "/app/dressing" },
  },
  {
    id: "stock-regles-categorie",
    date: "2026-12-03",
    tag: "nouveau",
    title: "Gestion de stock : une règle par catégorie, homme et femme séparés",
    summary: "Touchez « + Nouvelle règle », choisissez une catégorie de votre dressing (par exemple « Jean · Femme ») et dites quand la republier. Selio propose des republications préfaites (doudounes 7 jours, jeans 14 jours). Les onglets Republié, Prévu et En attente montrent ce qui se passe, avec le type d'article, le titre, le délai et la baisse ou hausse appliquée.",
    steps: [
      "Ouvrez Dressing intelligent › Gestion de stock intelligente.",
      "Touchez « + Nouvelle règle » ou « Ajouter » sur une suggestion.",
      "Suivez les onglets Republié, Prévu et En attente ; le journal complet garde tout.",
    ],
    link: { label: "Ouvrir la gestion de stock", href: "/app/gestion-stock" },
  },
  {
    id: "studio-plus-rapide",
    date: "2026-12-03",
    tag: "amélioré",
    title: "Studio plus rapide, et une attente claire",
    summary: "Studio lit l'étiquette et le mètre ruban en même temps, ne refait plus le tri quand vous l'avez corrigé, envoie des photos plus légères pour rédiger, et le mode rapide traite 2 articles à la fois. Pendant l'attente, une carte en haut de l'écran montre les étapes et le temps.",
    steps: [
      "Ajoutez vos photos dans Studio et touchez « Préparer l'annonce » ou « Mode rapide ».",
      "Suivez les étapes sur la carte noire en haut : rien n'est perdu si vous changez de page.",
    ],
    link: { label: "Ouvrir Studio", href: "/studio" },
  },
  {
    id: "studio-ordre-photos",
    date: "2026-12-03",
    tag: "corrigé",
    title: "Studio : l'ordre des photos et la couverture sont respectés",
    summary: "L'ordre que vous choisissez est gardé jusqu'à l'annonce (avant, Studio le retriait). Glissez les photos à la souris, ou au doigt avec la poignée sur téléphone ; l'étoile met une photo en couverture. À l'étape Annonce, vous pouvez encore changer l'ordre.",
    steps: [
      "Étape Photos : glissez une photo sur une autre, ou touchez les flèches.",
      "Touchez l'étoile pour mettre une photo en couverture.",
      "Étape Annonce : « Ordre des photos de l'annonce » pour un dernier ajustement.",
    ],
    link: { label: "Ouvrir Studio", href: "/studio" },
  },
  {
    id: "studio-prix-marche",
    date: "2026-12-03",
    tag: "nouveau",
    title: "Studio : votre prix comparé à la fourchette du marché",
    summary: "Indiquez votre prix de vente (facultatif). Studio calcule la fourchette du marché : si votre prix est dedans, publiez ; sinon il vous prévient « prix trop haut » ou « prix trop bas » et propose le bon prix. En mode rapide, une annonce hors fourchette reste en stock pour que vous la revoyiez.",
    steps: [
      "Saisissez « Prix de vente (facultatif) » avant de préparer, ou sur l'annonce.",
      "Lisez la carte verte (bon prix) ou orange (trop haut, trop bas).",
      "Touchez « Prendre … » pour appliquer le prix conseillé.",
    ],
    link: { label: "Ouvrir Studio", href: "/studio" },
  },
  {
    id: "charte-lisible",
    date: "2026-12-03",
    tag: "amélioré",
    title: "Selio plus lisible : textes plus grands, chiffres en gras",
    summary: "Les textes sont un peu plus grands, les chiffres clés et les décisions sont en gras sur des cartes contrastées, les textes secondaires sont plus foncés. Un petit « tink » confirme quand vous validez. Les fonctions pas encore prêtes sont marquées « Bientôt disponible ».",
    steps: [
      "Rien à faire : la nouvelle présentation s'applique partout.",
      "Le son vous gêne ? Paramètres › Apparence › « Son de validation » : Non.",
    ],
    link: { label: "Régler l'apparence", href: "/app/settings/apparence" },
  },
  {
    id: "recherche-internet",
    date: "2026-12-02",
    tag: "nouveau",
    title: "L'assistant cherche sur internet (3 recherches par jour)",
    summary: "Pour les questions de recherche (marques qui se vendent, prix du moment, tendances), l'assistant cherche sur internet et cite ses sources. Seule votre question est envoyée. 3 recherches par jour pendant la bêta.",
    steps: [
      "Ouvrez l'assistant et touchez « Internet » (le compteur montre ce qu'il vous reste).",
      "Posez votre question, par exemple « quelles doudounes se vendent en décembre ? ».",
      "Lisez la réponse et ouvrez les sources si besoin.",
    ],
  },
  {
    id: "meilleurs-clients",
    date: "2026-12-02",
    tag: "nouveau",
    title: "Vos meilleurs clients en tête de la page Clients",
    summary: "Les 3 clients qui achètent le plus chez vous, avec leurs commandes et leur chiffre d'affaires, et une idée pour les faire revenir. Nouveau tri « Meilleurs clients (CA) ».",
    steps: [
      "Ouvrez Clients : « Vos meilleurs clients » est en haut.",
      "Touchez un client pour voir sa fiche et ses commandes.",
      "Client fidèle (2 achats ou plus) : proposez-lui une petite remise sur le prochain achat.",
    ],
    link: { label: "Voir mes clients", href: "/app/customers" },
  },
  {
    id: "notifications-telephone",
    date: "2026-12-02",
    tag: "nouveau",
    title: "Notifications sur votre téléphone : messages, ventes, pauses",
    summary: "Nouveau message d'un acheteur, article vendu, annonce mise en ligne, compte mis en pause par Vinted, retour d'une commande, récap du lundi : Selio vous prévient sur votre téléphone ou votre ordinateur.",
    steps: [
      "Ouvrez Paramètres › Notifications et activez les notifications sur cet appareil (sur iPhone : ajoutez d'abord Selio à l'écran d'accueil).",
      "Choisissez ce que vous voulez recevoir : messages, ventes, retours, récap de la semaine.",
      "Touchez une notification : elle ouvre directement la bonne page.",
    ],
    link: { label: "Régler les notifications", href: "/app/settings/notifications" },
  },
  {
    id: "etat-du-compte",
    date: "2026-12-02",
    tag: "nouveau",
    title: "État de chaque compte Vinted",
    summary: "Sur chaque compte, un encart dit si tout va bien, s'il faut surveiller, si Selio a ralenti le rythme après un signal de Vinted, ou si le compte est en pause, avec quoi faire. Il s'appuie uniquement sur ce que Vinted a réellement signalé et sur les actions de Selio.",
    steps: [
      "Ouvrez Comptes › Comptes Vinted.",
      "Lisez l'encart « État du compte » sur chaque compte de vente.",
      "En pause ou ralenti : suivez les conseils affichés, le rythme normal revient tout seul.",
    ],
    link: { label: "Voir mes comptes", href: "/app/accounts" },
  },
  {
    id: "accord-une-fois",
    date: "2026-12-02",
    tag: "amélioré",
    title: "L'accord d'automatisation, une seule fois au démarrage",
    summary: "L'accord pour l'automatisation complète s'accepte directement dans le Démarrage, à l'étape de l'extension. Il vaut pour toute l'équipe, pour l'extension comme pour le Cloud, et n'est plus redemandé.",
    steps: [
      "Ouvrez Démarrage, étape « Extension et comptes Vinted ».",
      "Lisez les trois points, cochez la case et touchez « Accepter ».",
    ],
    link: { label: "Ouvrir le démarrage", href: "/app/onboarding" },
  },
  {
    id: "favoris-en-lot",
    date: "2026-12-02",
    tag: "nouveau",
    title: "Favoris : un seul message de lot quand on aime plusieurs articles",
    summary: "Un acheteur met deux de vos articles en favori ? Au lieu de deux messages, il reçoit un message de lot : « je vous fais les 2 à 42 €, une seule livraison ». Le prix ne descend jamais sous vos planchers.",
    steps: [
      "Ouvrez Automatisation › Messages aux favoris.",
      "Étape 3 : laissez « Regrouper en un message de lot » activé et choisissez la remise de lot.",
      "Personnalisez le message avec {articles}, {nombre} et {prix}.",
    ],
    link: { label: "Régler les favoris", href: "/app/automatisation/favoris" },
  },
  {
    id: "activite-equipe",
    date: "2026-12-02",
    tag: "nouveau",
    title: "Activité de l'équipe et rôles simplifiés",
    summary: "Dans Paramètres › Comptes et accès, voyez ce que chaque membre a fait en 7 jours : photos, annonces Studio, articles, messages, commandes. L'invitation ne propose plus que les rôles utiles.",
    steps: [
      "Ouvrez Paramètres › Comptes et accès.",
      "Le tableau « Activité de l'équipe » est sous la liste des membres.",
      "Pour inviter : Administrateur, Exécuteur ou Contributeur photos.",
    ],
    link: { label: "Voir l'équipe", href: "/app/settings/access" },
  },
  {
    id: "recap-semaine",
    date: "2026-12-02",
    tag: "nouveau",
    title: "Votre semaine en chiffres, comparée à votre moyenne",
    summary: "Sur la vue d'ensemble, « Votre semaine » montre vos ventes, réponses, offres et republications des 7 derniers jours, en gras, avec la tendance face à vos 3 semaines d'avant. Le lundi matin, le récap arrive aussi en notification et par e-mail.",
    steps: [
      "Ouvrez la Vue d'ensemble : la carte « Votre semaine » est sous le rapport du jour.",
      "Flèche verte : au-dessus de votre moyenne ; rouge : en dessous.",
      "Le récap du lundi se coupe dans Paramètres › Notifications.",
    ],
    link: { label: "Ouvrir la vue d'ensemble", href: "/app" },
  },
  {
    id: "commandes-et-retours",
    date: "2026-12-02",
    tag: "nouveau",
    title: "Commandes et retours : prévenu à chaque retour",
    summary: "Quand une commande est retournée ou remboursée, toute l'équipe reçoit une notification (téléphone compris) et le titulaire un e-mail. L'article revient en stock, prêt à être remis en ligne.",
    steps: [
      "Ouvrez Commandes et retours : la vue « Retours » les liste d'un geste.",
      "Pour recevoir les alertes sur votre téléphone, activez les notifications dans Paramètres › Notifications.",
      "Vous pouvez couper l'alerte « Retour d'une commande » sur la même page.",
    ],
    link: { label: "Ouvrir les commandes", href: "/app/orders" },
  },
  {
    id: "studio-prix-de-vente",
    date: "2026-12-02",
    tag: "amélioré",
    title: "Studio : votre prix de vente, vérifié par l'IA",
    summary: "Indiquez le prix auquel vous voulez vendre (facultatif) : l'annonce le reprend, et Selio vous dit s'il est trop haut, trop bas ou dans le marché.",
    steps: [
      "Dans Studio, remplissez « Prix de vente (facultatif) » avant de préparer l'annonce.",
      "Sous le prix de l'annonce, lisez l'avis : trop haut, trop bas ou bon prix.",
      "Gardez votre prix ou touchez le prix conseillé pour l'appliquer.",
    ],
    link: { label: "Ouvrir Studio", href: "/studio" },
  },
  {
    id: "stock-par-categorie",
    date: "2026-12-02",
    tag: "amélioré",
    title: "Gestion de stock : un réglage par catégorie de votre dressing",
    summary: "Le bouton « Ajouter une catégorie » propose d'abord les catégories réellement présentes dans votre dressing, avec leur nombre d'annonces. Le journal affiche la catégorie et chaque baisse ou hausse en clair.",
    steps: [
      "Ouvrez Gestion de stock intelligente, onglet « Par catégorie ».",
      "Ajoutez une catégorie (ex. Doudoune) et réglez son délai de republication (ex. 7 jours).",
      "Suivez chaque décision dans le Journal : catégorie, « Baisse 25 € → 22 € (−12 %) ».",
    ],
    link: { label: "Ouvrir la gestion de stock", href: "/app/gestion-stock" },
  },
  {
    id: "parler-conseiller",
    date: "2026-12-02",
    tag: "nouveau",
    title: "Parler à un conseiller depuis l'assistant",
    summary: "Une question sans réponse ? Envoyez un message à l'équipe Selio sans quitter la page : un conseiller vous répond par email.",
    steps: [
      "Ouvrez l'assistant (bouton « Assistant Selio »).",
      "Touchez « Parler à un conseiller », sous la discussion.",
      "Écrivez votre message, puis envoyez : la réponse arrive par email, à l'adresse de votre compte.",
    ],
  },
  {
    id: "bot-par-conversation",
    date: "2026-12-02",
    title: "Bot actif ou « je réponds moi-même », conversation par conversation",
    summary: "Vous voulez parler vous-même à un acheteur ? Coupez le bot dans cette conversation seulement : plus aucune réponse, relance ni négociation automatique n'y part.",
    steps: ["Ouvrez Messagerie, puis la conversation.", "Juste au-dessus du champ de message, touchez l'interrupteur « Le bot répond pour vous ».", "Il passe à « Vous répondez vous-même » ; touchez-le de nouveau pour réactiver le bot."],
    link: { label: "Ouvrir la messagerie", href: "/app/messages" },
    tag: "nouveau",
  },
  {
    id: "filtres-stock-intelligents",
    date: "2026-12-02",
    title: "Articles et stock : marge négative ou positive, catégories et marques déjà vendues",
    summary: "Les filtres de marge disent enfin un seuil clair (sous 0 € ou au-dessus de 0 €), et les listes « Catégorie » et « Marque » ne proposent que ce que vous avez déjà vendu.",
    steps: ["Ouvrez Articles et stock.", "Touchez « Marge négative (< 0 €) » pour voir les articles vendus à perte, ou « Marge positive (> 0 €) ».", "Choisissez une catégorie ou une marque vendue pour cibler votre stock."],
    link: { label: "Ouvrir le stock", href: "/app/items" },
    tag: "amélioré",
  },
  {
    id: "studio-photos-au-doigt",
    date: "2026-12-02",
    title: "Studio : l'ordre des photos et la couverture au doigt",
    summary: "Sur chaque photo : l'étoile la met en couverture, les flèches changent l'ordre, la corbeille la retire. Sur ordinateur, glissez-déposez les photos.",
    steps: ["Ouvrez Studio et ajoutez vos photos.", "Touchez ⭐ sur la photo qui doit être la couverture.", "Utilisez ← → pour remettre les autres dans l'ordre."],
    link: { label: "Ouvrir Studio", href: "/studio" },
    tag: "amélioré",
  },
  {
    id: "assistant-instantane",
    date: "2026-12-02",
    title: "Assistant : réponse immédiate, puis affinée par l'IA",
    summary: "L'assistant (bouton en haut de l'écran) affiche tout de suite la réponse de l'aide et le bouton vers le bon menu ; l'IA la reformule ensuite pour votre question.",
    steps: ["Touchez « Assistant » en haut de l'écran.", "Écrivez ce que vous voulez faire, par exemple « ajouter un compte ».", "Touchez le bouton proposé pour aller directement au bon menu."],
    tag: "amélioré",
  },
  {
    id: "beta-agence",
    date: "2026-12-02",
    title: "Bêta : tout est débloqué (offre Agence)",
    summary: "Pendant la bêta, toutes les fonctions et toutes les limites de l'offre Agence sont ouvertes, sans carte bancaire.",
    steps: ["Rien à faire : votre compte bêta passe en Agence automatiquement.", "Vérifiez dans Paramètres › Abonnement."],
    link: { label: "Voir mon abonnement", href: "/app/settings/billing" },
    tag: "nouveau",
  },
  {
    id: "publication-vinted",
    date: "2026-12-01",
    title: "Publication et republication automatiques sur Vinted",
    summary: "L'extension publie vos annonces sur Vinted à votre place (photos, titre, description, catégorie, marque, état, prix) et republie une annonce en supprimant l'ancienne.",
    steps: ["Activez le bot dans votre navigateur (Options de l'extension › Automatisation complète).", "Sur la fiche d'un article, touchez « Publier sur Vinted », ou cochez « Puis publier sur Vinted » dans le mode rapide de Studio.", "Gardez Chrome ouvert : l'annonce apparaît sur Vinted dans la minute."],
    link: { label: "Ouvrir le stock", href: "/app/items" },
    tag: "nouveau",
  },
  {
    id: "studio-mode-rapide",
    date: "2026-12-01",
    title: "Studio : le mode rapide fait tout en un clic",
    summary: "Mettez toutes les photos d'un coup : Studio les trie par article, rédige chaque annonce et l'enregistre, sans étape à valider.",
    steps: ["Ouvrez Studio et ajoutez toutes vos photos.", "Touchez « Mode rapide : tout faire ».", "Relisez les annonces créées depuis la liste qui s'affiche."],
    link: { label: "Ouvrir Studio", href: "/studio" },
    tag: "nouveau",
  },
  {
    id: "rapport-du-jour",
    date: "2026-12-01",
    title: "Votre rapport du jour",
    summary: "En haut de la vue d'ensemble : ce que Selio a fait pour vous aujourd'hui (réponses, offres, prix, annonces, ventes).",
    steps: ["Ouvrez la vue d'ensemble.", "Lisez la carte « Votre rapport du jour » ; « Tout le détail » ouvre le journal."],
    link: { label: "Ouvrir la vue d'ensemble", href: "/app" },
    tag: "nouveau",
  },
  {
    id: "prix-par-extension",
    date: "2026-12-01",
    title: "Baisses et hausses de prix faites sur Vinted",
    summary: "Une baisse ou une hausse décidée sous vos annonces est appliquée sur Vinted par l'extension, jamais sous votre prix plancher.",
    steps: ["Sur Vinted, ouvrez votre dressing et « Afficher Selio sous mes annonces ».", "Sous une annonce, touchez « Baisse de prix » ou « Hausse de prix ».", "Le prix change sur Vinted dans la minute."],
    link: { label: "Ouvrir le dressing intelligent", href: "/app/dressing" },
    tag: "nouveau",
  },
];

/** Date lisible : « 2 décembre 2026 ». */
export function changelogDateLabel(iso: string): string {
  const d = new Date(`${iso}T12:00:00Z`);
  return d.toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric", timeZone: "Europe/Paris" });
}
