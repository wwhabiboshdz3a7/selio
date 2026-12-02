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
