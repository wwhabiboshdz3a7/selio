import { BETA_DAYS, BETA_PLAN, CONNECTION_USAGE_LABELS, PACING_ADJUST_DAYS, PLAN_LABELS, PLAN_QUOTAS, RULE_KIND_LABELS, TRIAL_DAYS, VINTED_OFFER_MAX_DISCOUNT_RATE, autoBuySettings, buyerFees, orgSettings, ruleLimits, schedule } from "@selio/contracts";
import { REVIEW_THRESHOLD, SCORE_BANDS } from "./buying";
import { helpTokens, normalizeHelpText } from "./help-text";
import { DEFAULT_REPUBLISH_AFTER_DAYS } from "./online";
import { MIN_REPUBLISH_VARIANTS } from "./republish";

export { helpStem, helpTokens, normalizeHelpText } from "./help-text";

/**
 * Aide et FAQ de Selio : contenu unique partagé par la vitrine (/faq), l'application
 * (/app/help) et le serveur (POST /api/help/ask, passages transmis à l'IA).
 * Importé par « @selio/domain/help » (et non par l'index du paquet) pour que le contenu
 * n'alourdisse que les pages qui l'affichent.
 *
 * Règles de rédaction : réponses exactes par rapport au code actuel, aucune promesse ;
 * ce qui n'existe pas encore est dit « en préparation ». Les valeurs chiffrées viennent
 * des constantes du code (quotas, seuils, réglages par défaut) pour ne jamais diverger.
 * Aucun lien externe : seulement des chemins internes de l'application ou de la vitrine.
 */

export type HelpCategoryId =
  | "demarrer"
  | "tutoriels"
  | "comptes"
  | "generateur"
  | "dressing"
  | "achats"
  | "messagerie"
  | "automatisation"
  | "gestion"
  | "equipe"
  | "tarifs"
  | "donnees"
  | "filiales";

export interface HelpCategory {
  id: HelpCategoryId;
  title: string;
  summary: string;
}

export interface HelpEntry {
  /** Identifiant stable, sert d'ancre partageable (/faq#id). */
  id: string;
  categoryId: HelpCategoryId;
  question: string;
  /** Texte brut ; paragraphes séparés par une ligne vide. */
  answer: string;
  /** Mots que l'on tape pour chercher cette réponse (aident la recherche). */
  keywords: string[];
  /** Page de l'application ou de la vitrine où agir (chemin interne). */
  link?: { label: string; href: string };
  /** « planned » : en préparation, rien n'est commercialisé ni disponible. */
  status?: "planned";
  /**
   * Vidéo du tutoriel : vraie capture de l'application en démonstration (données fictives), tournée par
   * `pnpm tutos:video` (scripts/tutos/record-tutos.mjs) et servie depuis /tutos/. Jamais de vidéo inventée.
   */
  video?: { src: string; poster: string; seconds: number };
  /**
   * Animation explicative en motion design (`pnpm motion:video`, scripts/motion) : données fictives, présentée comme
   * une animation et jamais comme une capture de l'application.
   */
  animation?: { src: string; poster: string; seconds: number; title: string };
}

// ---------------------------------------------------------------------------
// Valeurs issues du code
// ---------------------------------------------------------------------------

function eur(cents: number): string {
  return cents % 100 === 0 ? `${cents / 100} €` : `${(cents / 100).toFixed(2).replace(".", ",")} €`;
}
function pct(rate: number): string {
  return `${Math.round(rate * 1000) / 10} %`.replace(".", ",");
}
function num(n: number): string {
  return n >= 1000 ? `${Math.floor(n / 1000)} ${String(n % 1000).padStart(3, "0")}` : String(n);
}
const band = (key: (typeof SCORE_BANDS)[number]["key"]) => SCORE_BANDS.find((b) => b.key === key)!;

// ---------------------------------------------------------------------------
// Contenu
// ---------------------------------------------------------------------------

export const HELP_CATEGORIES: readonly HelpCategory[] = [
  { id: "demarrer", title: "Démarrer", summary: "Ce qu'est Selio, les premiers pas, l'essai gratuit et l'aide." },
  { id: "tutoriels", title: "Tutoriels pas à pas", summary: "Les gestes clés, étape par étape : relier Vinted, importer son stock, créer une annonce, régler la négociation, les relances, Track, Selio Bot, l'équipe, le téléphone et l'abonnement." },
  { id: "comptes", title: "Comptes Vinted et extension", summary: "Plusieurs comptes vente, achat et perso, l'extension navigateur et ses jetons." },
  { id: "generateur", title: "Générateur d'annonces et IA", summary: "Des photos à l'annonce, le prix conseillé, le rôle exact de l'IA." },
  { id: "dressing", title: "Dressing et republication", summary: "La note de chaque annonce et les republications pré-faites." },
  { id: "achats", title: "Selio Bot : bonnes affaires et achat", summary: "La recherche selon vos critères, bien écrire ses mots-clés, la note sur 100, « À valider », l'achat automatique et le mode simulation." },
  { id: "messagerie", title: "Messagerie et marges", summary: "Les réponses aux acheteurs, la décision sur une offre, le calcul de la marge." },
  { id: "automatisation", title: "Automatisation", summary: "Messages aux favoris, réponse et négociation automatiques, après-vente, bordereaux et stock automatique." },
  { id: "gestion", title: "Stock, commandes et analyses", summary: "Articles, import CSV, commandes, expédition, clients et indicateurs." },
  { id: "equipe", title: "Équipe, comptes et accès", summary: "Propriétaire, administrateur, opérateur, lecture seule ; inviter et retirer." },
  { id: "tarifs", title: "Tarifs et abonnement", summary: "L'essai de 14 jours, les offres Starter, Pro et Agence, les quotas par filiale et le paiement." },
  { id: "donnees", title: "Données, sécurité et confidentialité", summary: "Où sont vos données, export, suppression, protection du compte, IA." },
  { id: "filiales", title: "Les filiales Selio", summary: "Les cinq filiales : Selio Manager (avec Selio Cloud et Selio Agent), Selio Studio, Selio Track, Selio Bot et Selio Compte." },
];

/**
 * Aide écrite (page « Aide écrite », séparée de la page Aide avec ses questions) : les mêmes questions,
 * regroupées par filiale. Le regroupement est une vue : il ne change ni les catégories, ni la recherche.
 */
export type HelpFilialeId = "manager" | "studio" | "track" | "bot" | "cloud" | "compte" | "extension" | "beta-paiement";

export interface HelpFiliale {
  id: HelpFilialeId;
  title: string;
  summary: string;
}

export const HELP_FILIALES: readonly HelpFiliale[] = [
  { id: "manager", title: "Selio Manager", summary: "Gérer et automatiser votre activité Vinted : stock, messages, négociation, relances, commandes, marges." },
  { id: "studio", title: "Selio Studio", summary: "Créer vos annonces à partir de vos photos, avec l'IA." },
  { id: "track", title: "Selio Track", summary: "Analyser le marché avant d'acheter ou de vendre." },
  { id: "bot", title: "Selio Bot", summary: "Trouver les bonnes affaires et les acheter, dans vos limites." },
  { id: "cloud", title: "Selio Cloud", summary: "Répondre aux acheteurs même quand votre ordinateur est éteint." },
  { id: "compte", title: "Compte, équipe et données", summary: "Vos comptes Vinted, votre équipe, vos données et Selio Compte." },
  { id: "extension", title: "Extension", summary: "Relier Vinted à Selio depuis votre navigateur." },
  { id: "beta-paiement", title: "Bêta et paiement", summary: "L'essai, la bêta, les offres et le paiement." },
];

const FILIALE_BY_ENTRY: Record<string, HelpFilialeId> = {
  "tuto-annonce-studio": "studio", "studio-ou-generateur": "studio",
  "tuto-filtre-track": "track", "selio-track": "track", "track-ou-bot": "track", "analyse-revendeurs": "track",
  "tuto-regler-bot": "bot", "selio-bot": "bot", "manager-ou-bot": "bot",
  "selio-cloud": "cloud", "cloud-et-agent": "cloud", "cloud-comment-ca-marche": "cloud", "rythme-ajuste": "cloud",
  "generateur-compte": "compte", "tuto-inviter-agent": "compte", "agence-marque-blanche": "compte", "plusieurs-comptes": "compte", "categories-comptes": "compte", "mot-de-passe-vinted": "compte",
  "republier-depuis-vinted": "extension", "tuto-relier-vinted": "extension", "installer-extension": "extension", "relier-avec-jeton": "extension", "un-compte-par-profil": "extension", "ordinateur-allume": "extension", "depannage-extension": "extension", "role-extension": "extension", "statut-compte-extension": "extension", "revoquer-extension": "extension",
  "tuto-code-promo-abonnement": "beta-paiement",
  "tuto-bot-navigateur": "extension", "tuto-verifier-page-vinted": "extension", "tuto-mettre-a-jour-extension": "extension", "tuto-depot-photos": "studio",
};

const FILIALE_BY_CATEGORY: Record<HelpCategoryId, HelpFilialeId> = {
  demarrer: "manager", tutoriels: "manager", comptes: "compte", generateur: "studio", dressing: "manager", achats: "bot", messagerie: "manager",
  automatisation: "manager", gestion: "manager", equipe: "compte", tarifs: "beta-paiement", donnees: "compte", filiales: "manager",
};

/** Filiale d'une question (aide écrite) : d'abord la question elle-même, sinon sa catégorie. */
export function helpFilialeOf(entry: Pick<HelpEntry, "id" | "categoryId">): HelpFilialeId {
  return FILIALE_BY_ENTRY[entry.id] ?? FILIALE_BY_CATEGORY[entry.categoryId];
}

/** Question d'ouverture de l'aide écrite : la vue d'ensemble des filiales. */
export const HELP_OVERVIEW_ID = "comprendre-selio";

let ENTRIES: readonly HelpEntry[] | null = null;

/**
 * Les questions et réponses, construites à la première lecture (le contenu ne pèse pas sur
 * les pages qui ne l'affichent pas : il n'entre que dans les morceaux qui l'utilisent).
 */
export function helpEntries(): readonly HelpEntry[] {
  ENTRIES ??= buildHelpEntries();
  return ENTRIES;
}

function buildHelpEntries(): HelpEntry[] {
  const Q = PLAN_QUOTAS;
  const P = PLAN_LABELS;
  const AUTO_BUY = autoBuySettings.parse({});
  const BUYER_FEES = buyerFees.parse({});
  const RETENTION = orgSettings.parse({}).retentionDays;
  const LIMITS = ruleLimits.parse({});
  const SCHEDULE = schedule.parse({});
  const AUTOMATION = orgSettings.parse({}).automation;
  return [
  // ---- Démarrer -----------------------------------------------------------
  {
    id: HELP_OVERVIEW_ID,
    categoryId: "demarrer",
    question: "Comment comprendre tout ça ?",
    answer: "Selio, c'est plusieurs outils pour revendre sur Vinted, rangés en filiales. Chacune fait une chose.\n\nSelio Manager est le centre : votre stock, vos messages, la négociation, les relances, les commandes et vos marges. C'est là que vous passez le plus de temps. Selio Cloud fait partie du Manager : il répond à vos acheteurs même quand votre ordinateur est éteint.\n\nSelio Studio écrit vos annonces à partir de vos photos. Selio Track regarde le marché pour vous dire ce qui se vend et à quel prix. Selio Bot cherche les bonnes affaires et peut les acheter, dans vos limites. Selio Compte regroupe les services autour de vos comptes Vinted.\n\nL'extension relie Vinted à Selio depuis votre navigateur : sans elle, Selio ne voit pas vos conversations. Pour commencer : reliez votre compte Vinted avec l'extension, importez votre stock, puis réglez la négociation.",
    keywords: ["comprendre", "vue d'ensemble", "résumé", "filiales", "par où", "commencer", "perdu", "tout ça", "explication"],
    link: { label: "Par où commencer", href: "/app/onboarding" },
  },
  {
    id: "selio-c-est-quoi",
    categoryId: "demarrer",
    question: "Qu'est-ce que Selio ?",
    answer: "Selio est un outil de gestion pour les revendeurs Vinted : stock, annonces, conversations, clients, commandes, achats et marges au même endroit. Il réunit un générateur d'annonces par l'IA, un dressing qui note chaque annonce, une messagerie qui applique vos règles de négociation, la recherche de bonnes affaires et des analyses calculées sur vos ventes. Il s'organise en cinq filiales : Selio Manager, Selio Studio, Selio Track, Selio Bot et Selio Compte.",
    keywords: ["présentation", "outil", "logiciel", "application", "revendeur", "revente", "gestion", "à quoi sert"],
    animation: { src: "/motion/selio-en-30-secondes.mp4", poster: "/motion/selio-en-30-secondes.jpg", seconds: 30, title: "Selio en 30 secondes" },
  },
  {
    id: "affiliation-vinted",
    categoryId: "demarrer",
    question: "Selio est-il affilié à Vinted ?",
    answer: "Non. Selio est un outil indépendant, ni affilié à Vinted ni approuvé par Vinted. Vinted ne propose pas d'API publique pour les vendeurs : Selio ne promet aucune compatibilité officielle et n'utilise pas de faux OAuth. Il passe par une extension qui lit la page Vinted que vous avez ouverte dans votre navigateur.",
    keywords: ["officiel", "partenaire", "approuvé", "affilié", "lien avec vinted", "api", "autorisé", "légal"],
  },
  {
    id: "premiers-pas",
    categoryId: "demarrer",
    question: "Par où commencer ?",
    answer: "La page Démarrage propose six étapes courtes : compte et organisation, préférences, reprise d'un autre outil, extension et comptes Vinted (installation guidée), règles IA et marge, puis une checklist. Ensuite : ajoutez vos autres comptes Vinted (menu Comptes), générez une première annonce à partir de vos photos et réglez vos marges dans Vendre › Négociation et marges.",
    keywords: ["commencer", "débuter", "configuration", "installation", "onboarding", "démarrage", "premiers pas"],
    link: { label: "Ouvrir le démarrage", href: "/app/onboarding" },
  },
  {
    id: "mobile",
    categoryId: "demarrer",
    question: "Selio fonctionne-t-il sur mobile ?",
    answer: "Oui. L'interface s'adapte aux petits écrans et l'application peut être installée sur l'écran d'accueil (application web installable), en mode clair ou sombre. Le générateur d'annonces accepte les photos prises avec le téléphone. L'extension, elle, ne fonctionne que dans un navigateur d'ordinateur (Chrome, Edge, Brave ou Chromium).",
    keywords: ["téléphone", "smartphone", "iphone", "android", "tablette", "installer l'application", "mode sombre"],
  },
  {
    id: "nouveautes",
    categoryId: "demarrer",
    question: "Où voir les nouveautés de Selio et comment s'en servir ?",
    answer: "Chaque nouvelle fonction est présentée dans Aide › Nouveautés, avec un mode d'emploi en quelques étapes et un bouton vers la bonne page. Les plus récentes sont en haut.",
    keywords: ["nouveautés", "nouveauté", "changelog", "mise à jour", "quoi de neuf", "nouvelles fonctions", "dernières fonctions", "guide"],
    link: { label: "Voir les nouveautés", href: "/app/nouveautes" },
  },
  {
    id: "parler-conseiller",
    categoryId: "demarrer",
    question: "Comment parler à un conseiller Selio ?",
    answer: "Ouvrez l'assistant (bouton « Assistant Selio »), touchez « Parler à un conseiller » sous la discussion, écrivez votre message et envoyez. L'équipe Selio le reçoit tout de suite et vous répond par email, à l'adresse de votre compte.",
    keywords: ["conseiller", "parler", "humain", "contacter", "support", "équipe", "aide", "joindre", "contact"],
    link: { label: "Ouvrir l'aide", href: "/app/help" },
  },
  {
    id: "assistant-aide",
    categoryId: "demarrer",
    question: "Comment fonctionne l'assistant d'aide ?",
    answer: "Il cherche dans cette FAQ les passages les plus pertinents pour votre question, puis affiche une réponse avec ses questions sources, cliquables. Sur le site public, la réponse est tirée directement de la FAQ par une recherche locale. En mode connecté, l'assistant IA rédige la réponse à partir de ces mêmes passages, sans rien ajouter d'autre ; si l'IA est indisponible, la réponse de la FAQ s'affiche.\n\nLes questions posées à l'aide ne sont pas décomptées de la limite IA de votre plan.",
    keywords: ["aide", "assistant", "poser une question", "support", "chercher", "faq", "réponse"],
    link: { label: "Ouvrir l'aide", href: "/app/help" },
  },
  {
    id: "assistant-actions",
    categoryId: "demarrer",
    question: "L'assistant peut-il ouvrir la bonne page à ma place, déjà remplie ?",
    answer: [
      "Oui : écrivez-le comme vous le diriez, l'assistant ouvre la bonne page, déjà remplie avec ce qu'il a compris (affiché en pastilles). Rien n'est jamais fait sur Vinted à votre place : vous relisez et vous validez.",
      "1. « Je veux vendre ma veste Levi's taille M, achetée 12 € » : Selio Studio s'ouvre avec le type, la marque, la taille et le prix d'achat. Ajoutez vos photos.",
      "2. « Trouve-moi des Levi's 501 W30 à moins de 25 € » : une nouvelle recherche de Selio Bot s'ouvre, remplie (marque, mots-clés, taille, prix maximum). Vérifiez, puis « Créer ».",
      "3. « Mes messages », « mes colis à envoyer », « republier mes jeans » : la messagerie sur les non lus, les commandes payées à expédier, la Gestion de stock intelligente.",
      "4. « Combien j'ai vendu ce mois-ci ? » : la réponse s'affiche sur place (ventes, chiffre d'affaires et bénéfice si vous avez accès aux finances). Aussi « la semaine », « le mois dernier », « depuis janvier ».",
      "5. « Mets tout en pause » : l'assistant propose un bouton ; rien ne s'arrête avant votre clic.",
      "Une question (« comment… ? », « pourquoi… ? ») reste une question : l'assistant y répond à partir de l'aide, sans rien ouvrir tout seul. Sur ordinateur, la même chose se fait au clavier avec la palette (⌘K sur Mac, Ctrl+K sur Windows).",
    ].join("\n\n"),
    keywords: ["assistant", "avec mes mots", "vendre un article", "trouve moi", "pré-rempli", "combien j'ai vendu", "mes chiffres", "actions directes"],
    link: { label: "Générer une annonce", href: "/studio" },
  },
  {
    id: "raccourcis-clavier",
    categoryId: "demarrer",
    question: "Quels sont les raccourcis clavier sur ordinateur (Windows et Mac) ?",
    answer: [
      "La palette de commandes s'ouvre avec ⌘K sur Mac ou Ctrl+K sur Windows (ou « / »), d'où que vous soyez. Écrivez ce que vous voulez faire, avec vos mots (« vendre une robe Sézane taille 38 », « comptabilité »), puis Entrée. Le bouton « Rechercher, agir… » en bas du menu fait la même chose.",
      "« g » puis une lettre ouvre une page : d tableau de bord, s Studio, m messagerie, c commandes, a articles, r gestion de stock, b Selio Bot, t Selio Track, h aide. « ? » affiche la liste. Ces raccourcis ne s'activent jamais pendant que vous écrivez dans un champ.",
      "Dans la messagerie, ⌘+Entrée (Mac) ou Ctrl+Entrée (Windows) envoie le message.",
      "Glissez des photos depuis l'Explorateur (Windows) ou le Finder (Mac) sur n'importe quelle page : Selio Studio s'ouvre avec elles. Une fois Selio installé comme application, un clic droit sur son icône (barre des tâches, Dock) propose « Vendre un article », « Messages non lus », « Commandes à envoyer » et « Bonnes affaires », et « Ouvrir avec » sur une photo l'envoie à Studio.",
    ].join("\n\n"),
    keywords: ["raccourci", "raccourcis", "clavier", "ctrl k", "cmd k", "commande k", "palette", "windows", "mac", "ordinateur", "glisser", "déposer", "explorateur", "finder", "installer l'application"],
  },

  // ---- Tutoriels pas à pas ------------------------------------------------
  // Une étape par paragraphe (« 1. … »), avec les libellés exacts des boutons de l'application.
  {
    id: "tuto-tout-connecter",
    categoryId: "tutoriels",
    question: "Comment tout connecter, du compte Vinted aux automatisations ?",
    answer: [
      "Comptez 10 minutes. Dans l'ordre :",
      "1. Comptes : reliez votre compte Vinted et choisissez son usage (Vente, Achat ou Perso). Selio n'agit jamais sur un compte Perso.",
      "2. Extension Selio : installez-la dans Chrome (Paramètres › Extension, ou le premier écran de Selio). Elle relie votre Vinted à Selio sans jamais demander votre mot de passe.",
      "3. Automatisation complète : dans les options de l'extension, activez « Automatisation complète dans ce navigateur » et acceptez l'accord. Tant que Chrome est ouvert, Selio peut répondre, relancer et publier pour vous.",
      "4. Messages aux favoris : réglez la remise et le message, puis une règle par type d'article si vous voulez (doudoune, jean…). Sur la page « Notifications » de Vinted, l'extension affiche vos favoris avec le bouton pour leur écrire.",
      "5. Relances : activez « Relancer après 24 h sans réponse » et relisez le message.",
      "6. Gestion de stock : ajoutez vos règles de republication par catégorie.",
      "7. Ordinateur éteint : Selio Cloud fait la même chose depuis nos serveurs (offre Agence).",
    ].join("\n\n"),
    video: { src: "/tutos/tuto-tout-connecter.mp4", poster: "/tutos/tuto-tout-connecter.jpg", seconds: 32 },
    keywords: ["tutoriel", "connecter", "tout connecter", "démarrer", "extension", "automatisation complète", "favoris", "relances", "cloud"],
    link: { label: "Ouvrir les comptes", href: "/app/accounts" },
  },
  {
    id: "connecteur-ia-mcp",
    categoryId: "demarrer",
    question: "Puis-je utiliser Selio depuis Claude, ChatGPT ou Cursor ?",
    answer: "Oui, avec le connecteur IA (MCP) : Paramètres › Connecteur IA, « Créer un jeton », puis copiez la ligne prête pour Claude Code, Claude Desktop ou Cursor. L'assistant peut résumer vos ventes, lister vos articles, lire et créer vos règles de stock, voir vos filtres Track et préparer un brouillon d'annonce. Il voit ce que votre rôle voit (montants masqués compris), demande confirmation avant de modifier, et ne publie, n'écrit ni n'achète jamais sur Vinted. Claude.ai et ChatGPT dans le navigateur demandent une connexion « Se connecter avec Selio » : bientôt disponible.",
    keywords: ["mcp", "connecteur", "claude", "chatgpt", "cursor", "ia", "assistant", "jeton", "api"],
    link: { label: "Connecteur IA", href: "/app/settings/connecteur" },
  },
  {
    id: "tuto-relier-vinted",
    categoryId: "tutoriels",
    question: "Comment relier mon compte Vinted à Selio avec l'extension ?",
    answer: [
      "Il faut un ordinateur avec Chrome, Edge, Brave ou Chromium, et votre compte Selio. Selio ne vous demande jamais votre mot de passe Vinted. Le parcours complet, avec des schémas, est dans Comptes Vinted › « Installer l'extension Selio, pas à pas » (et dans Démarrage).",
      `1. Dans Selio, menu Comptes › Comptes Vinted, cliquez « Ajouter un compte », donnez-lui un nom et choisissez sa catégorie : ${CONNECTION_USAGE_LABELS.sale}, ${CONNECTION_USAGE_LABELS.purchase} ou ${CONNECTION_USAGE_LABELS.personal}.`,
      "2. Cliquez « Télécharger l'extension » : le fichier selio-extension.zip vient du site Selio lui-même. Décompressez-le (clic droit › « Extraire tout… ») et rangez le dossier obtenu à un endroit stable.",
      "3. Ouvrez la page des extensions (chrome://extensions, edge://extensions ou brave://extensions, à coller dans la barre d'adresse), activez « Mode développeur », cliquez « Charger l'extension non empaquetée » et choisissez le dossier décompressé. Épinglez l'extension avec la pièce de puzzle.",
      "4. Dans la même page de Selio, nommez ce navigateur et cliquez « Créer un jeton ». Copiez-le tout de suite : il ne s'affiche qu'une fois.",
      "5. Dans les options de l'extension (ouvertes seules après l'installation), l'adresse de Selio est déjà remplie : collez le jeton, cliquez « Associer » et acceptez l'autorisation demandée par le navigateur.",
      "6. Ouvrez Vinted dans ce même navigateur, connecté à votre compte. La fenêtre de l'extension affiche « Associée », et dans Selio le compte passe à « Connecté ».",
      "Si le compte reste « Prêt » ou passe « Expiré », rouvrez Vinted dans ce navigateur et vérifiez que le jeton n'a pas été révoqué.",
    ].join("\n\n"),
    keywords: ["tutoriel", "relier vinted", "lier mon compte", "associer l'extension", "jeton", "brancher vinted", "installer l'extension pas à pas", "ajouter un compte", "ajouter un compte vinted", "ajouter mon compte", "connecter mon compte vinted", "nouveau compte vinted"],
    link: { label: "Comptes Vinted", href: "/app/accounts" },
  },
  {
    id: "tuto-importer-stock",
    categoryId: "tutoriels",
    question: "Comment importer mon stock depuis un fichier CSV, étape par étape ?",
    answer: [
      "1. Ouvrez Articles et stock, puis « Importer » (ou « Importer un CSV » quand le stock est vide).",
      "2. Cliquez « Télécharger le modèle » : un fichier CSV d'exemple, une ligne par article (titre, marque, taille, état, statut, prix d'achat, frais, prix affiché, date d'achat, notes).",
      "3. Remplissez-le dans votre tableur (ou adaptez votre propre fichier : séparateur point-virgule ou virgule, en-têtes en français ou en anglais), puis enregistrez-le au format CSV.",
      "4. Cliquez « Importer des fichiers » (ou « Importer un dossier entier ») et choisissez vos fichiers CSV, ou glissez-les. Chaque ligne est vérifiée et un tableau affiche les problèmes éventuels ; rien n'est encore enregistré.",
      "5. Corrigez les lignes en erreur dans le fichier si vous voulez les garder (elles seraient ignorées), puis cliquez « Importer … article(s) ».",
      "Les articles arrivent dans Articles et stock avec le statut indiqué. Ajoutez ensuite les photos depuis la fiche de chaque article.",
    ].join("\n\n"),
    keywords: ["tutoriel", "importer", "csv", "tableur", "excel", "fichier", "modèle", "reprendre mon stock", "inventaire"],
    link: { label: "Importer des articles", href: "/app/items/import" },
  },
  {
    id: "tuto-annonce-studio",
    categoryId: "tutoriels",
    question: "Comment créer une annonce avec Selio Studio, étape par étape ?",
    answer: [
      `Selio Studio est inclus dans les offres ${P.pro} et ${P.agence}. Il ne devine jamais une mesure : chaque valeur indique d'où elle vient, ou reste vide avec une question.`,
      "1. Ouvrez Studio, puis « Importer des fichiers », « Importer un dossier entier » ou « Prendre une photo » (de tout type : Selio garde les photos) : face, dos, étiquette, défauts, et le mètre ruban posé à plat sur l'article pour les mesures (12 photos au plus pas à pas ; jusqu'à 400 en mode rapide). Elles sont réduites dans votre navigateur avant l'envoi.",
      "2. Choisissez le compte Vente et, si vous les connaissez, le type de pièce, la marque, la taille et le prix d'achat (pour la marge et le prix plancher). Cliquez « Préparer l'annonce ».",
      "3. Tri des photos : vérifiez que chaque photo est rangée avec le bon article et le bon rôle ; corrigez par glisser-déposer si besoin. Pour changer l'ordre de l'annonce, glissez une photo (au doigt : maintenez la poignée) ou utilisez les flèches ; l'étoile met une photo en couverture.",
      "4. « Continuer vers l'étiquette » : marque, taille, matière et référence lues sur l'étiquette, avec leur confiance. Répondez aux questions et confirmez les lectures peu sûres (« Confirmer »).",
      "5. « Continuer vers les mesures » : les mesures lues sur le mètre ruban. Une mesure absente reste vide ; ajoutez-la vous-même si vous la connaissez.",
      "6. « Générer l'annonce » : titre, description et prix conseillé en trois stratégies. Relisez et modifiez tout. Les champs marqués « (facultatif) » peuvent rester vides.",
      "Prix de vente (facultatif) : Selio affiche la fourchette du marché. Dans la fourchette, tout va bien ; au-dessus, il prévient « prix trop haut » (l'article risque de ne pas partir), en dessous « prix trop bas » (vous perdez de l'argent), avec un bouton pour prendre le prix conseillé.",
      "7. « Enregistrer en brouillon » ou « Publier » (« Publier quand même » si le prix sort de la fourchette) : l'article passe « En vente » dans Selio. La mise en ligne sur Vinted reste un geste de votre part (boutons pour copier le titre et la description).",
    ].join("\n\n"),
    video: { src: "/tutos/tuto-annonce-studio.mp4", poster: "/tutos/tuto-annonce-studio.jpg", seconds: 40 },
    keywords: ["tutoriel", "studio", "créer une annonce", "photos", "étiquette", "mesures", "mètre ruban", "générer l'annonce", "préparer l'annonce", "ordre des photos", "couverture", "prix trop haut", "prix trop bas", "fourchette"],
    link: { label: "Ouvrir Studio", href: "/app/studio" },
  },
  {
    id: "tuto-negociation-ia",
    categoryId: "tutoriels",
    question: "Comment régler la négociation par l'IA, étape par étape ?",
    answer: [
      "Pas de barème : pour chaque article, l'IA décide la remise maximale (prix du marché, ancienneté, vues, favoris, votre marge), sans jamais passer sous votre prix plancher ni votre marge minimale. Seuls le titulaire et les administrateurs peuvent modifier ces réglages.",
      "1. Renseignez le prix d'achat de vos articles (fiche de l'article) : c'est lui qui fixe le prix plancher, sous lequel Selio n'accepte jamais une offre.",
      "2. Ouvrez Automatisation › Négociation automatique. Laissez « L'IA décide la remise de chaque article » activé (désactivé : Selio ne baisse jamais et propose le prix affiché).",
      "3. Réglez vos garde-fous : la marge minimale en pourcentage et en euros, que l'IA ne franchit jamais.",
      "4. Décidez des lots (« Proposer une remise de lot »). Les articles qui ne partent pas sont republiés par la gestion de stock intelligente, où l'IA peut aussi décider d'en baisser le prix.",
      "5. Personnalisez les messages (accueil, contre-offre, offre finale, acceptation, repli) et les horaires de réponse (« Je réponds entre … »). À droite, une conversation d'exemple suit vos réglages.",
      "6. Activez « Négociation automatique activée » et enregistrez. La règle s'applique aux offres de vos comptes Vente ; les comptes Perso ne sont jamais concernés.",
      "Par défaut, chaque réponse reste un brouillon à valider dans la messagerie (Paramètres › Assistant IA › validation avant envoi). Avec l'automatisation complète (options de l'extension, navigateur ouvert, ouverte à tous pendant la bêta ; ou Selio Cloud, ordinateur éteint), les réponses de négociation partent seules, dans vos marges. Une offre que la négociation fait attendre ou vous transmet ne reçoit jamais de réponse générique.",
    ].join("\n\n"),
    keywords: ["tutoriel", "négociation", "négocier", "ia", "paliers", "plancher", "contre-offre", "offre finale", "régler la négociation"],
    link: { label: "Négociation automatique", href: "/app/automatisation/negociation" },
    animation: { src: "/motion/negociation-ia.mp4", poster: "/motion/negociation-ia.jpg", seconds: 20, title: "La négociation par l'IA" },
  },
  {
    id: "tuto-relances-republication",
    categoryId: "tutoriels",
    question: "Comment activer les relances et la republication, étape par étape ?",
    answer: [
      `Relance après 24 h : ${P.pro} prépare un brouillon à valider dans la messagerie ; ${P.agence} relance seul par Selio Cloud quand il est ouvert, sinon en brouillon ; ${P.starter} n'a pas de relance. Une seule relance par conversation, sans chiffre ni « dernier prix ».`,
      "1. Ouvrez Automatisation › Relances : l'état, la limite de votre offre et les dernières actions s'affichent.",
      "2. Le texte de la relance se règle dans Automatisation › Négociation automatique (« Message après l'offre finale (relance) »).",
      "3. Pour l'activer, ouvrez « Règles, horaires et file des tâches », cliquez « Nouvelle règle » et choisissez « Relance après 24 h sans réponse » (ou « Relance sans réponse »), avec ses horaires et ses limites. Activez-la.",
      `4. Republication : dans le Dressing intelligent, le filtre « À republier » liste les annonces en ligne depuis ${DEFAULT_REPUBLISH_AFTER_DAYS} jours ou plus. « Republier » propose une variante prête ; remettez l'annonce en ligne sur Vinted, puis cliquez « J'ai republié » pour suivre son rendement.`,
      "5. Pour l'automatiser, ouvrez Gestion de stock intelligente : une règle par catégorie (par exemple « jean : republier après 10 jours ») ; le prix de la copie republiée est décidé par l'IA, jamais sous le plancher, ou reste le même si vous le désactivez.",
      "Le bouton « Arrêter toutes les automatisations » de la page Automatisation coupe tout d'un coup ; la reprise se fait au même endroit.",
    ].join("\n\n"),
    video: { src: "/tutos/tuto-relances-republication.mp4", poster: "/tutos/tuto-relances-republication.jpg", seconds: 19 },
    keywords: ["tutoriel", "relance", "relancer", "24 h", "republication", "republier", "dormant", "activer les relances", "nouvelle règle"],
    link: { label: "Relances", href: "/app/automatisation/relances" },
  },
  {
    id: "tuto-filtre-track",
    categoryId: "tutoriels",
    question: "Comment suivre un filtre Selio Track et recevoir ses alertes ?",
    answer: [
      `Selio Track est inclus dans ${P.pro} (${Q.pro.trackFiltersFollowed} filtres suivis) et ${P.agence} (${Q.agence.trackFiltersFollowed}). Il ne garde que des statistiques : aucune annonce, aucun pseudo, aucune photo.`,
      "1. Ouvrez Track › Filtres suivis, puis « Nouveau filtre » : donnez-lui un nom, puis les critères (marques, mots-clés, tailles, prix maximal, catégories, états) et enregistrez.",
      "2. Le filtre est relu toutes les 2 heures. La page du filtre montre le prix médian jour par jour et les annonces nouvelles et disparues (une disparition reste une estimation : vendue ou retirée).",
      "3. Dans la page du filtre, section « Alertes de tendance », cochez « Recevoir les alertes de ce filtre » et réglez ce qui vous intéresse : « Écart du prix médian, en % », « Seuil de nouvelles annonces par lecture », « Baisse du délai de vente, en % ». Enregistrez.",
      "4. Pour les recevoir sur le téléphone, activez les notifications dans Paramètres › Notifications (voir le tutoriel sur l'installation de l'application). Une alerte au plus par filtre et par règle toutes les 24 h.",
      "5. « Mettre en pause » arrête la relecture d'un filtre sans le perdre ; « Reprendre » le relance.",
      "Tant que la lecture en direct n'est pas ouverte sur le serveur, Track l'indique (« en cours d'activation ») : vos filtres sont enregistrés et lus dès l'ouverture.",
    ].join("\n\n"),
    video: { src: "/tutos/tuto-filtre-track.mp4", poster: "/tutos/tuto-filtre-track.jpg", seconds: 23 },
    keywords: ["tutoriel", "track", "filtre", "filtres suivis", "alerte", "alertes de tendance", "prix médian", "suivre le marché", "nouveau filtre"],
    link: { label: "Filtres suivis", href: "/track/filtres" },
  },
  {
    id: "tuto-regler-bot",
    categoryId: "tutoriels",
    question: "Comment régler Selio Bot : recherches, limites de dépenses et achat rapide ?",
    answer: [
      "1. Ouvrez Selio Bot, puis la page des bonnes affaires, et cliquez « Nouvelle recherche » : nom, marques, mots-clés, tailles, catégories, prix d'achat maximal, marge cible et budget de la recherche. Enregistrez.",
      `2. Les affaires trouvées sont notées sur 100 et triées de la meilleure à la moins bonne ; à partir de ${REVIEW_THRESHOLD}/100, elles arrivent dans « À valider ». Ouvrez « Comment lire la note » pour le détail des critères.`,
      `3. Fixez vos limites de dépenses (lien « Réglages » de l'encadré « Limites de dépenses ») : budget par jour (${eur(AUTO_BUY.dailyCapCents)} par défaut) et maximum par achat (${eur(AUTO_BUY.maxItemCents)} par défaut), port et protection acheteurs compris. Un achat qui dépasse une limite est bloqué, même validé à la main.`,
      "4. Achat rapide : ouvrez une affaire, cliquez « Ouvrir l'annonce sur Vinted », vérifiez et payez vous-même sur Vinted, puis revenez cliquer « Je l'ai achetée » en indiquant le prix réellement payé. L'article arrive dans le stock de Selio Manager avec son prix d'achat.",
      "5. Alertes sur le téléphone : Paramètres › Notifications, avec la note minimale d'une alerte et les heures calmes.",
      "L'achat automatique s'ouvre progressivement, par l'équipe Selio et organisation par organisation : tant qu'il n'est pas ouvert pour la vôtre, l'achat rapide vous propose chaque affaire à valider en 1 clic.",
    ].join("\n\n"),
    keywords: ["tutoriel", "bot", "selio bot", "recherche", "nouvelle recherche", "budget", "limites de dépenses", "achat rapide", "je l'ai achetée"],
    link: { label: "Selio Bot", href: "/bot" },
  },
  {
    id: "tuto-inviter-agent",
    categoryId: "tutoriels",
    question: "Comment ajouter un collaborateur avec Selio Agent, étape par étape ?",
    answer: [
      `Selio Agent, c'est le travail en équipe dans Selio Manager. Nombre de personnes : ${Q.starter.members} avec ${P.starter}, jusqu'à ${Q.pro.members} avec ${P.pro}, jusqu'à ${Q.agence.members} avec ${P.agence}. Seuls le titulaire et les administrateurs peuvent inviter.`,
      "1. Ouvrez Paramètres › Comptes et accès, section « Inviter un membre ».",
      "2. Saisissez son email et choisissez son rôle : administrateur, exécuteur (publie et répond, sans voir les finances), contributeur photos (ajoute des photos et prépare des annonces) ou lecture seule (par exemple votre comptable). Cliquez « Inviter ».",
      "3. Si l'email part, la personne reçoit un lien valable 7 jours. Sinon, Selio affiche le « Lien d'invitation » : cliquez « Copier le lien » et envoyez-le-lui vous-même.",
      "4. Elle ouvre le lien, choisit son nom et son mot de passe, et arrive directement dans votre organisation. Quelqu'un qui a déjà un compte Selio retrouve l'organisation en se connectant.",
      "5. Depuis la même page, vous changez son rôle ou retirez son accès à tout moment ; un membre retiré perd l'accès immédiatement. Le rôle titulaire ne s'attribue pas par invitation : invitez la personne, puis nommez-la titulaire.",
    ].join("\n\n"),
    keywords: ["tutoriel", "agent", "selio agent", "collaborateur", "inviter", "lien d'invitation", "copier le lien", "rôle", "équipe"],
    link: { label: "Comptes et accès", href: "/app/settings/access" },
  },
  {
    id: "tuto-installer-telephone",
    categoryId: "tutoriels",
    question: "Comment installer l'application Selio sur mon téléphone ?",
    answer: [
      "Selio s'installe depuis le navigateur, sans passer par un magasin d'applications.",
      "1. iPhone : ouvrez Selio dans Safari, touchez le bouton Partager, puis « Sur l'écran d'accueil ». Ouvrez ensuite Selio depuis sa nouvelle icône (c'est indispensable pour recevoir les notifications).",
      "2. Android : ouvrez Selio dans Chrome, touchez le menu (les trois points), puis « Installer l'application » ou « Ajouter à l'écran d'accueil ».",
      "3. Ordinateur : dans Chrome ou Edge, cliquez l'icône d'installation à droite de la barre d'adresse.",
      "4. Connectez-vous. L'application se met à jour toute seule à chaque nouvelle version.",
      "5. Pour les alertes : Paramètres › Notifications › « Activer les alertes sur ce téléphone », puis « Envoyer une notification de test ». Si le navigateur a bloqué les notifications, autorisez-les dans les réglages du site et revenez sur cette page.",
    ].join("\n\n"),
    video: { src: "/tutos/tuto-installer-telephone.mp4", poster: "/tutos/tuto-installer-telephone.jpg", seconds: 19 },
    keywords: ["tutoriel", "installer", "application", "téléphone", "iphone", "android", "écran d'accueil", "notifications", "pwa"],
    link: { label: "Paramètres › Notifications", href: "/app/settings/notifications" },
  },
  {
    id: "tuto-code-promo-abonnement",
    categoryId: "tutoriels",
    question: "Comment ajouter un code promo et choisir mon abonnement ?",
    answer: [
      `Seul le titulaire de l'organisation gère l'abonnement. L'essai dure ${TRIAL_DAYS} jours avec les fonctions de l'offre ${P.pro}.`,
      "1. Un code reçu avant de vous inscrire : saisissez-le dans le champ « Code promo » de l'inscription (un lien qui contient le code le remplit tout seul).",
      "2. Déjà inscrit : Paramètres › Abonnement, « Ajouter un code promo », saisissez le code, puis « Appliquer ». Le prix remisé s'affiche à côté du prix normal ; une seule offre par organisation.",
      `3. Choisissez votre forfait (${P.starter}, ${P.pro} ou ${P.agence}) et la périodicité (mensuelle ou annuelle), puis « Choisir cette offre ». Un récapitulatif indique le prix, la remise, la fin de l'essai et la première échéance.`,
      "4. Tant que le paiement n'est pas activé, Selio l'écrit clairement : aucune carte n'est demandée et rien n'est débité. Une fois le paiement activé, « Enregistrer ma carte » ouvre la page de paiement sécurisée de Stripe ; pendant l'essai, la carte est seulement enregistrée : rien n'est débité ni réservé. Pendant la bêta, aucune carte n'est demandée.",
      "5. Plus tard : « Changer d'offre » s'applique au prochain renouvellement ; la résiliation prend effet à la fin de la période payée. Vos factures sont dans Paramètres › Factures.",
    ].join("\n\n"),
    keywords: ["tutoriel", "code promo", "promo", "appliquer", "choisir cette offre", "abonnement", "forfait", "s'abonner", "changer d'offre"],
    link: { label: "Paramètres › Abonnement", href: "/app/settings/billing" },
  },
  {
    id: "tuto-bot-navigateur",
    categoryId: "tutoriels",
    question: "Comment activer le bot dans mon navigateur (réponses automatiques aux acheteurs) ?",
    answer: [
      "Le bot lit votre messagerie Vinted et répond aux acheteurs à votre place, dans votre Chrome, tant qu'il est ouvert et connecté à Vinted. Aucun mot de passe Vinted n'est demandé.",
      "1. Installez l'extension Selio et reliez-la (Comptes Vinted › « Télécharger l'extension »).",
      "2. Dans Selio, ouvrez Selio Cloud › « Accord et risques » et acceptez l'accord : il vaut aussi pour l'extension.",
      "3. Dans Chrome, clic droit sur l'icône Selio › « Options », section « Automatisation complète dans ce navigateur ».",
      "4. Activez votre compte Vinted. Les règles de réponse IA et de négociation sont créées, et la validation avant envoi est coupée.",
      "5. Laissez Chrome ouvert, connecté à Vinted. Suivez ce que fait le bot dans Journal des tâches › « File et historique » (source « Navigateur »).",
    ].join("\n\n"),
    keywords: ["bot", "automatisation complète", "répondre automatiquement", "réponses automatiques", "activer le bot", "navigateur", "extension", "ia répond", "messagerie automatique"],
    link: { label: "Ouvrir l'automatisation", href: "/app/automatisation" },
  },
  {
    id: "tuto-changer-prix",
    categoryId: "tutoriels",
    question: "Comment baisser ou monter le prix d'une annonce Vinted depuis Selio ?",
    answer: [
      "La hausse ou la baisse de prix est faite par l'extension, dans votre Chrome : elle ouvre la page « Modifier l'annonce », saisit le nouveau prix et enregistre. Jamais sous votre prix plancher.",
      "1. Activez d'abord l'automatisation complète dans votre navigateur (voir « Comment activer le bot dans mon navigateur »).",
      "2. Sur Vinted, ouvrez votre annonce, puis cliquez le bouton Selio : le panneau « Actions sur votre annonce » s'ouvre.",
      "3. Si l'article n'est pas encore dans Selio, cliquez d'abord « Enregistrer les modifications de l'annonce ».",
      "4. Cliquez « Baisse de prix » ou « Hausse de prix », choisissez le pourcentage, puis confirmez (ou « Planifier » pour une date).",
      "5. Dans les minutes qui suivent, un onglet s'ouvre en arrière-plan et le prix change sur Vinted ; le prix de l'article suit dans Selio. Rechargez l'annonce pour vérifier.",
      "À chaque republication, l'IA peut aussi décider le prix de la copie, article par article (Gestion de stock › « Prix décidé par l'IA à chaque republication ») ; désactivé, l'annonce est republiée au même prix.",
    ].join("\n\n"),
    keywords: ["baisser le prix", "baisse de prix", "hausse de prix", "changer le prix", "modifier le prix", "prix annonce", "réduire le prix", "augmenter le prix"],
    link: { label: "Ouvrir le dressing intelligent", href: "/app/dressing" },
  },
  {
    id: "tuto-verifier-page-vinted",
    categoryId: "tutoriels",
    question: "Comment vérifier que le bot reconnaît bien les pages Vinted ?",
    answer: [
      "L'extension peut contrôler, sans rien cliquer ni envoyer, que tout ce dont le bot a besoin est trouvé sur la page ouverte.",
      "1. Dans Chrome, connecté à Vinted, ouvrez votre messagerie Vinted.",
      "2. Cliquez l'icône Selio, puis « Vérifier cette page » : chaque élément s'affiche avec une coche verte ou une croix rouge.",
      "3. Faites de même sur une conversation (zone de réponse, bouton « Envoyer »).",
      "4. Puis sur la page « Modifier l'annonce » d'une de vos annonces (champ du prix, bouton « Enregistrer ») ; n'enregistrez rien.",
      "5. En cas de croix rouge, cliquez « Copier le rapport » et transmettez-le à l'équipe Selio : il ne contient que la structure de la page, jamais vos messages, pseudos ni prix.",
    ].join("\n\n"),
    keywords: ["vérifier cette page", "page vinted non reconnue", "diagnostic", "le bot ne marche pas", "rapport", "extension ne fait rien"],
    link: { label: "Ouvrir les comptes", href: "/app/accounts" },
  },
  {
    id: "tuto-depot-photos",
    categoryId: "tutoriels",
    question: "Comment prendre les photos au téléphone et préparer l'annonce sur le PC ?",
    answer: [
      "Le dépôt de photos de Studio fait passer les photos d'un article du téléphone au PC, par votre compte Selio. Les lots sont effacés au bout de 7 jours.",
      "1. Sur le téléphone, connecté à Selio, ouvrez Studio › « Dépôt de photos ».",
      "2. Donnez un nom au lot (par exemple « Veste Levi's bleue ») et, si besoin, une note pour la personne au PC.",
      "3. « Prendre une photo », « Importer des fichiers » ou « Importer un dossier » : face, dos, étiquette, défauts. Elles sont réduites sur le téléphone avant l'envoi.",
      "4. Cliquez « Envoyer ».",
      "5. Sur le PC, ouvrez la même page : le lot apparaît dans « Lots reçus ». Cliquez « Préparer l'annonce » : Studio s'ouvre avec les photos.",
    ].join("\n\n"),
    keywords: ["dépôt de photos", "téléphone", "photos du téléphone", "envoyer les photos au pc", "transférer les photos", "lot", "studio téléphone"],
    link: { label: "Ouvrir le dépôt de photos", href: "/studio/depot" },
  },
  {
    id: "tuto-mettre-a-jour-extension",
    categoryId: "tutoriels",
    question: "Comment mettre à jour l'extension Selio ?",
    answer: [
      "Installée depuis le Chrome Web Store, l'extension se met à jour toute seule : Chrome vérifie les nouvelles versions plusieurs fois par jour. Pour forcer la mise à jour tout de suite :",
      "1. Ouvrez chrome://extensions dans la barre d'adresse.",
      "2. Activez « Mode développeur » en haut à droite.",
      "3. Cliquez « Mettre à jour » : Chrome télécharge la dernière version publiée.",
      "4. Vérifiez le numéro de version : clic droit sur l'icône Selio › Options, ligne « Extension ».",
      "5. Rechargez vos onglets Vinted (touche F5) ; les onglets Selio ouverts se rechargent d'eux-mêmes.",
      "L'extension reste reliée à votre compte : rien à refaire. Si Selio affiche « Extension trop ancienne », la mise à jour n'est pas encore passée.",
    ].join("\n\n"),
    keywords: ["mettre à jour l'extension", "mise à jour", "nouvelle version", "extension context invalidated", "recharger l'extension", "version de l'extension", "trop ancienne"],
    link: { label: "Ouvrir Démarrage", href: "/app/onboarding" },
  },

  {
    id: "republier-depuis-vinted",
    categoryId: "dressing",
    question: "Comment republier plusieurs annonces depuis mon dressing Vinted ?",
    answer: [
      "1. Ouvrez votre propre profil sur vinted.fr, extension reliée (pastille verte), puis cliquez le bouton Selio en bas à droite : la barre Selio apparaît en bas, au centre.",
      "2. Cliquez « Sélectionner » : une case ronde apparaît sur la photo de chaque annonce. Cochez-les, ou « Tout sélectionner ».",
      "3. Cliquez « Republier » : un récapitulatif liste les annonces (titre, prix), rappelle que le prix est décidé par l'IA à partir du marché et que la republication se fait une à une, à un rythme humain.",
      "4. « Confirmer » : Selio programme les republications. Elles sont faites par l'extension en automatisation complète (Options de l'extension), tant qu'un onglet Vinted est ouvert.",
      "Conseil : restez sous 30 republications par jour et par compte. Au premier signal de Vinted (CAPTCHA, avertissement), tout se met en pause.",
      "« Terminer » quitte le mode sélection. « Planifier » choisit une date ; si Vinted n'est pas ouvert à l'heure prévue, la tâche attend sa prochaine ouverture.",
    ].join("\n\n"),
    keywords: ["republier", "republication", "dressing", "sélectionner", "tout sélectionner", "dock", "barre selio", "remonter mes annonces", "planifier"],
    link: { label: "Dressing intelligent", href: "/app/dressing" },
  },

  // ---- Comptes Vinted et extension ---------------------------------------
  {
    id: "plusieurs-comptes",
    categoryId: "comptes",
    question: "Puis-je connecter plusieurs comptes Vinted ?",
    answer: `Oui. Dans le menu Comptes › Comptes Vinted, chaque compte reçoit une catégorie : ${CONNECTION_USAGE_LABELS.sale}, ${CONNECTION_USAGE_LABELS.purchase} ou ${CONNECTION_USAGE_LABELS.personal}, modifiable en un clic. Le nombre de comptes dépend de l'offre : ${Q.starter.connections} compte avec ${P.starter}, jusqu'à ${Q.pro.connections} avec ${P.pro} (et pendant l'essai de ${TRIAL_DAYS} jours), jusqu'à ${Q.agence.connections} avec ${P.agence}. Aucun compte supplémentaire à la carte ; au-delà de ${Q.agence.connections} comptes, sur devis.`,
    keywords: ["multicompte", "multi-comptes", "plusieurs boutiques", "deuxième compte", "un autre compte", "combien de comptes", "connecter plusieurs comptes"],
    link: { label: "Comptes Vinted", href: "/app/accounts" },
  },
  {
    id: "categories-comptes",
    categoryId: "comptes",
    question: "À quoi servent les catégories Vente, Achat et Perso ?",
    answer: "Vente : les annonces publiées et négociées par Selio (générateur, dressing, messagerie, automatisations). Achat : le compte qui achète les bonnes affaires, utilisé par « À valider » et par l'achat auto. Perso : visible dans Selio, mais jamais utilisé par les automatisations ni par l'achat auto ; le générateur le propose en dernier, signalé comme tel.",
    keywords: ["catégorie", "compte vente", "compte achat", "compte perso", "personnel", "usage du compte"],
    link: { label: "Comptes Vinted", href: "/app/accounts" },
  },
  {
    id: "mot-de-passe-vinted",
    categoryId: "comptes",
    question: "Faut-il donner mon mot de passe Vinted à Selio ?",
    answer: "Non, jamais. Vinted ne propose pas de connexion officielle pour les outils tiers : Selio passe par son extension, dans le navigateur où vous êtes déjà connecté à Vinted. L'extension ne lit ni ne stocke votre mot de passe, vos cookies ou votre session Vinted.",
    keywords: ["mot de passe", "identifiants", "connexion vinted", "cookies", "session", "login"],
  },
  {
    id: "installer-extension",
    categoryId: "comptes",
    question: "Comment installer et relier l'extension ?",
    answer: [
      "1. Sur un ordinateur, avec Chrome, Edge ou Brave, ouvrez la fiche Selio du Chrome Web Store (bouton « Ajouter à Chrome » dans Démarrage ou Comptes Vinted), puis « Ajouter à Chrome » › « Ajouter l'extension ».",
      "2. Épinglez-la : pièce de puzzle à droite de la barre d'adresse, puis l'épingle à côté de « Selio ».",
      "3. Revenez sur Selio, connecté à votre compte : l'extension se relie toute seule, sans jeton à copier. Démarrage affiche « Extension reliée ».",
      "4. Ouvrez vinted.fr connecté à votre compte : le bouton Selio apparaît en bas à droite. Cliquez-le puis « Relier @votre-pseudo » : la pastille passe au vert.",
      "Si la liaison automatique échoue, Selio affiche la cause et propose « Relier avec un jeton (secours) ».",
    ].join("\n\n"),
    keywords: ["installer", "extension", "chrome", "edge", "brave", "chrome web store", "relier", "associer", "plugin", "ajouter à chrome"],
    link: { label: "Démarrage", href: "/app/onboarding" },
  },
  {
    id: "relier-avec-jeton",
    categoryId: "comptes",
    question: "La liaison automatique échoue : comment relier l'extension avec un jeton ?",
    answer: [
      "1. Dans Selio, page Démarrage (étape Extension) ou dans l'encart « Extension Selio », ouvrez « Relier avec un jeton (secours) » puis « Créer un jeton ». Copiez-le : il n'est affiché qu'une fois.",
      "2. Clic droit sur l'icône Selio de la barre d'outils › Options.",
      "3. Dans « Relier avec un jeton (secours) », collez le jeton (il commence par slx_), laissez l'adresse de Selio telle quelle, puis « Relier ».",
      "L'écran « État » des Options passe à « Connecté ». Le jeton vaut 90 jours ; « Dissocier » le révoque.",
    ].join("\n\n"),
    keywords: ["jeton", "token", "liaison", "relier", "échec", "secours", "slx", "ne se relie pas", "manuel"],
    link: { label: "Démarrage", href: "/app/onboarding" },
  },
  {
    id: "un-compte-par-profil",
    categoryId: "comptes",
    question: "Faut-il un profil Chrome différent pour chaque boutique Vinted ?",
    answer: "Un compte Vinted par profil Chrome. Vinted n'accepte qu'un compte connecté à la fois dans un navigateur : créez un profil Chrome par compte (icône de profil en haut à droite › Ajouter), installez l'extension dans chaque profil, connectez-vous à Vinted avec le bon compte, puis cliquez « Relier @pseudo » sur le bouton Selio. Chaque profil garde son compte ; tous arrivent dans le même espace Selio.",
    keywords: ["profil chrome", "un compte par profil", "changer de compte vinted", "autre profil", "extension et comptes"],
    link: { label: "Comptes Vinted", href: "/app/accounts" },
  },
  {
    id: "ordinateur-allume",
    categoryId: "comptes",
    question: "Dois-je laisser mon ordinateur allumé ?",
    answer: "Avec l'extension seule : oui, Selio agit tant que Chrome est ouvert avec un onglet Vinted (même en arrière-plan). Ce qui est prévu pendant que l'ordinateur est éteint attend la prochaine ouverture de Vinted, puis part au rythme décidé par Selio. Avec Selio Cloud : non, les réponses et la négociation continuent ordinateur éteint.",
    keywords: ["ordinateur allumé", "éteint", "laisser allumé", "fermer chrome", "cloud", "en arrière-plan", "veille"],
    link: { label: "Selio Cloud", href: "/cloud" },
  },
  {
    id: "depannage-extension",
    categoryId: "comptes",
    question: "Dépannage : bulle Selio absente, pastille rouge ou CAPTCHA, que faire ?",
    answer: [
      "Bulle Selio absente sur Vinted : rechargez la page (F5). Vérifiez dans chrome://extensions que Selio est activée, et que vous êtes sur vinted.fr, .be ou .com.",
      "Pastille rouge : le compte Vinted de cet onglet n'est pas relié. Cliquez la bulle puis « Relier @pseudo ». Si Selio ne détecte pas votre pseudo, connectez-vous à Vinted puis rechargez.",
      "« Extension non reliée » : ouvrez Selio dans ce même navigateur, connecté à votre compte. Si cela échoue, suivez « Relier avec un jeton (secours) ».",
      "CAPTCHA, avertissement ou « trop de requêtes » de Vinted : Selio met aussitôt le compte en pause et ne retente rien. Résolvez le CAPTCHA vous-même sur Vinted, vérifiez votre compte, puis cliquez « Reprendre » dans les Options de l'extension.",
      "Extension trop ancienne : voir « Comment mettre à jour l'extension Selio ? ».",
    ].join("\n\n"),
    keywords: ["dépannage", "bulle absente", "bouton absent", "pastille rouge", "captcha", "bloqué", "ne marche pas", "problème extension", "trop de requêtes"],
  },
  {
    id: "role-extension",
    categoryId: "comptes",
    question: "Que fait l'extension sur Vinted ?",
    answer: "Sur une page article, elle capture l'annonce vers votre stock (statut « En stock »). Sur une conversation, elle affiche vos règles de prix et prépare une réponse que vous relisez ; « Insérer dans le champ de réponse » ne fait qu'insérer le texte : c'est vous qui cliquez sur Envoyer. Elle ne clique jamais à votre place et ne contourne aucune protection.\n\nStatut : expérimental. La lecture des pages a été construite sur des pages d'exemple et doit encore être validée sur vinted.fr.",
    keywords: ["extension", "capturer", "capture", "importer une annonce", "préparer une réponse", "expérimental"],
  },
  {
    id: "statut-compte-extension",
    categoryId: "comptes",
    question: "Pourquoi mon compte Vinted n'est-il pas « Connecté » ?",
    answer: "Le statut d'un compte Vinted suit la dernière activité de l'extension : « Prêt » tant qu'elle n'a jamais été vue, « Connecté » si elle a donné signe de vie depuis moins d'une heure, « Dégradé » entre une heure et 24 heures, « Expiré » au-delà. Ouvrez Vinted dans le navigateur où l'extension est reliée, et vérifiez que son jeton n'est ni révoqué ni expiré.",
    keywords: ["en attente", "pas connecté", "expiré", "dégradé", "statut", "problème", "ne marche pas"],
  },
  {
    id: "revoquer-extension",
    categoryId: "comptes",
    question: "Comment couper l'accès de l'extension ?",
    answer: "Depuis l'extension : clic droit sur l'icône Selio › Options › « Dissocier » : le jeton est révoqué auprès de Selio et effacé de l'extension. Désinstaller l'extension (chrome://extensions › Supprimer) coupe aussi tout. Un jeton expire de lui-même au bout de 90 jours.",
    keywords: ["révoquer", "jeton", "dissocier", "couper", "retirer l'accès", "token", "appareil perdu"],
  },

  // ---- Générateur d'annonces et IA ---------------------------------------
  {
    id: "generateur-annonces",
    categoryId: "generateur",
    question: "Comment fonctionne le générateur d'annonces ?",
    answer: "Ajoutez jusqu'à 12 photos (face, dos, étiquette, défauts), ou jusqu'à 400 d'un coup en mode rapide : Studio les range par article. Elles sont compressées dans votre navigateur avant l'envoi. L'IA identifie la pièce et rédige le titre, la description, la marque, la catégorie, la taille, l'état et les couleurs ; vous pouvez ajouter des indications (marque, taille, notes, prix d'achat). Vous relisez et modifiez tout, puis vous enregistrez en brouillon ou mettez en vente sur le compte choisi.",
    keywords: ["générateur", "créer une annonce", "photos", "rédiger", "titre", "description", "studio"],
    animation: { src: "/motion/studio.mp4", poster: "/motion/studio.jpg", seconds: 20, title: "Selio Studio : des photos à l'annonce" },
    link: { label: "Générer une annonce", href: "/app/studio" },
  },
  {
    id: "publication-vinted",
    categoryId: "generateur",
    question: "Le générateur publie-t-il l'annonce sur Vinted à ma place ?",
    answer: "Non. « Publier directement » met l'article « En vente » dans Selio, rattaché au compte Vinted choisi, et il apparaît dans le dressing. La mise en ligne sur Vinted reste un geste manuel : des boutons copient le titre et la description. Rien n'est enregistré ni publié sans votre clic.",
    keywords: ["publier", "mettre en ligne", "poster", "publication automatique", "vinted", "copier"],
  },
  {
    id: "prix-conseille",
    categoryId: "generateur",
    question: "D'où vient le prix conseillé ?",
    answer: "Jamais de l'IA. Il est calculé à partir de ventes comparables : les ventes réelles de votre organisation, complétées par un marché simulé tant que la lecture en direct n'est pas ouverte. Avec peu de comparables, Selio le signale et propose une estimation prudente. Si vous indiquez le prix d'achat, un prix plancher est calculé avec vos règles de marge.\n\nDans Studio, le prix de vente est facultatif : Selio montre la fourchette du marché et prévient si votre prix est trop haut ou trop bas.",
    keywords: ["prix", "estimation", "combien vendre", "prix de vente", "comparables", "valeur"],
  },
  {
    id: "role-ia",
    categoryId: "generateur",
    question: "Que fait l'IA, et que ne fait-elle pas ?",
    answer: "Elle rédige : les réponses aux acheteurs, les annonces à partir des photos et les réponses de l'aide. Elle décide aussi un pourcentage par article : la remise maximale acceptée en négociation (0 à 40 %) et la baisse éventuelle au moment d'une republication (0 à 30 %), en lisant le marché, l'ancienneté, les vues, les favoris et votre marge ; vous pouvez désactiver l'un et l'autre. Le reste est fixé par vos règles : jamais sous votre prix plancher ni votre marge minimale, et accepter, contre-proposer ou vous confier une offre suit une politique fixe. Chaque sortie est vérifiée (forme attendue, aucun lien ni HTML, pourcentages bornés, aucune fuite du plancher ni du prix d'achat) avant d'être utilisée.",
    keywords: ["ia", "intelligence artificielle", "décision", "contrôle", "fiable", "vérification", "chatgpt"],
  },
  {
    id: "modele-ia",
    categoryId: "generateur",
    question: "Quel modèle d'IA utilise Selio ?",
    answer: "Mon modèle perso : un modèle privé (un modèle de texte et, s'il est configuré, un modèle de vision pour lire les photos), appelé uniquement par le serveur Selio, jamais depuis votre navigateur. Sans modèle de vision, le générateur le signale : l'annonce est rédigée sans lire les photos. Son raccordement est en préparation : l'état de l'IA l'indique dans Paramètres › Assistant IA.",
    keywords: ["modèle", "ollama", "qwen", "vision", "ia personnelle", "serveur ia", "simulateur"],
    link: { label: "Paramètres › Assistant IA", href: "/app/settings/ai" },
  },
  {
    id: "ia-indisponible",
    categoryId: "generateur",
    question: "Que se passe-t-il si l'IA est indisponible ?",
    answer: "Selio le dit, sans faire passer un texte simulé pour une réponse du modèle. Quand le repli est autorisé, un gabarit fixe, signalé comme tel, prend le relais ; sinon, une erreur explicite s'affiche et vous rédigez à la main. Après plusieurs échecs d'affilée, l'IA est mise en pause un court instant. L'état de l'IA, en pourcentages (disponibilité, réponses validées, replis), est dans Paramètres › Assistant IA.",
    keywords: ["panne", "indisponible", "erreur", "lent", "ne répond pas", "gabarit", "état de l'ia"],
    link: { label: "Paramètres › Assistant IA", href: "/app/settings/ai" },
  },
  {
    id: "limite-ia",
    categoryId: "generateur",
    question: "L'usage de l'IA est-il limité ?",
    answer: "Chaque plan fixe une limite mensuelle de sécurité, et l'organisation peut en choisir une plus basse dans Paramètres › Assistant IA (0 = la limite du plan). La consommation s'affiche en pourcentage ; à la limite, la demande est refusée proprement, sans aucune facturation en plus. Les questions posées à l'aide ne sont pas décomptées.",
    keywords: ["quota", "limite", "combien de requêtes", "consommation ia", "plafond", "épuisé"],
    link: { label: "Abonnement et consommation", href: "/app/settings/billing" },
  },
  {
    id: "reglages-ia",
    categoryId: "generateur",
    question: "Peut-on régler le ton et la signature de l'IA ?",
    answer: "Oui, dans Paramètres › Assistant IA : ton (chaleureux et concis, neutre et professionnel, ou très court), signature ajoutée en fin de message, validation humaine avant envoi (activée par défaut) et activation de l'assistant. Ces réglages sont réservés au propriétaire et aux administrateurs.",
    keywords: ["ton", "signature", "style", "réglages ia", "personnaliser", "validation humaine"],
    link: { label: "Paramètres › Assistant IA", href: "/app/settings/ai" },
  },

  // ---- Dressing et republication -----------------------------------------
  {
    id: "note-annonce",
    categoryId: "dressing",
    question: "Comment est calculée la note d'une annonce ?",
    answer: "Sur 100 : visibilité (vues par jour en ligne, 25 points), attractivité (favoris par rapport aux vues et offres reçues, 25), qualité de l'annonce (photos, titre, description et attributs, 30) et prix face au marché (médiane des ventes comparables, 20). 80 et plus : excellente ; de 60 à 79 : bonne ; de 40 à 59 : à améliorer ; en dessous : faible. Chaque note s'accompagne des améliorations concrètes à faire.",
    keywords: ["note", "score", "dressing", "sur 100", "performance", "qualité de l'annonce", "améliorer"],
    link: { label: "Dressing intelligent", href: "/app/dressing" },
  },
  {
    id: "quand-republier",
    categoryId: "dressing",
    question: "Quand faut-il republier une annonce ?",
    answer: `Par défaut, dès ${DEFAULT_REPUBLISH_AFTER_DAYS} jours en ligne ; le délai se règle dans le dressing (de 5 à 30 jours, par le propriétaire ou un administrateur). Le filtre « À republier » liste les annonces concernées et leur nombre s'affiche dans le menu.`,
    keywords: ["republier", "quand", "délai", "7 jours", "une semaine", "annonce ancienne", "remonter"],
    link: { label: "Dressing intelligent", href: "/app/dressing" },
  },
  {
    id: "variantes-republication",
    categoryId: "dressing",
    question: "Que sont les republications pré-faites ?",
    answer: `Pour chaque annonce, 10 variantes sont prêtes (au moins ${MIN_REPUBLISH_VARIANTS}) : titre, description, prix, photo de couverture et créneau conseillé, par exemple « Classique optimisé », « Marque en premier », « Mots-clés de recherche » ou « Dernier prix ». Aucune ne descend sous votre prix plancher. Selio alterne pour ne pas republier deux fois la même et, quand toutes ont servi, repart de la plus performante.`,
    keywords: ["variantes", "republication", "pré-faites", "modèles", "titres", "créneau"],
  },
  {
    id: "comment-republier",
    categoryId: "dressing",
    question: "Comment republier une annonce avec Selio ?",
    answer: "Ouvrez « Republier » sur l'annonce, copiez la variante conseillée et remettez l'annonce en ligne sur Vinted, puis cliquez « J'ai republié » : la variante est marquée utilisée et son rendement (vues et favoris 48 h après) est suivi. Depuis l'annonce, c'est un geste manuel. Pour que Selio republie seul, au bon moment, réglez la Gestion de stock intelligente (une règle par catégorie) : elle passe par l'extension en automatisation complète ou par Selio Cloud.",
    keywords: ["republier", "j'ai republié", "remettre en ligne", "rendement", "48 h", "suivi"],
    animation: { src: "/motion/gestion-stock.mp4", poster: "/motion/gestion-stock.jpg", seconds: 20, title: "La gestion de stock intelligente" },
  },
  {
    id: "statistiques-annonces",
    categoryId: "dressing",
    question: "D'où viennent les vues et les favoris de mes annonces ?",
    answer: "Ce sont les chiffres enregistrés sur chaque article ; leur relevé automatique sur Vinted par l'extension est en préparation. La note d'une annonce en dépend : sans chiffres, la visibilité et l'attractivité restent basses.",
    keywords: ["vues", "favoris", "statistiques", "chiffres", "audience", "relevé"],
  },

  // ---- Bonnes affaires, À valider, Achat auto ----------------------------
  {
    id: "note-affaire",
    categoryId: "achats",
    question: "Comment Selio Bot note-t-il une bonne affaire ?",
    answer: "Sur 100 : marge estimée face à votre marge cible, port et protection acheteurs inclus (40 points), taux de marge (15), état et photos (15), marque et demande prouvée par des ventes comparables (15), fiabilité du vendeur (10), port et fraîcheur de l'annonce (5). Hors budget, la note est plafonnée à 59 ; avec une marge nulle ou négative, à 10. Le détail de chaque critère est affiché.",
    keywords: ["note", "score", "radar", "bot", "bonne affaire", "calcul", "sur 100", "critères", "score d'intérêt"],
    animation: { src: "/motion/selio-bot.mp4", poster: "/motion/selio-bot.jpg", seconds: 20, title: "Selio Bot : les bonnes affaires" },
    link: { label: "Bonnes affaires", href: "/app/radar" },
  },
  {
    id: "seuils-affaires",
    categoryId: "achats",
    question: `Que signifient les seuils ${REVIEW_THRESHOLD} et ${band("great").min} ?`,
    answer: `À partir de ${REVIEW_THRESHOLD}/100, une affaire apparaît dans « À valider ». La grille complète : en dessous de ${band("fair").min}, ${band("weak").label.toLowerCase()} ; de ${band("fair").min} à ${band("fair").max}, ${band("fair").label.toLowerCase()} ; de ${band("good").min} à ${band("good").max}, ${band("good").label.toLowerCase()}, à valider à la main ; de ${band("great").min} à ${band("great").max}, ${band("great").label.toLowerCase()}, seuil conseillé pour l'achat auto ; ${band("exceptional").min} et plus, ${band("exceptional").label.toLowerCase()}.`,
    keywords: ["seuil", "75", "85", "à valider", "grille", "exceptionnelle", "faible"],
  },
  {
    id: "source-radar",
    categoryId: "achats",
    question: "D'où viennent les annonces analysées par Selio Bot ?",
    answer: "De Vinted, en direct : Selio Cloud lit les pages de recherche Vinted de vos recherches, depuis votre compte Achat, les plus récentes d'abord. Chaque annonce qui correspond est notée sur 100. En démonstration seulement, les annonces viennent d'un simulateur (données fictives).",
    keywords: ["radar", "bot", "source", "annonces", "recherche", "vraies annonces", "simulateur", "d'où"],
  },
  {
    id: "bien-ecrire-mots-cles",
    categoryId: "achats",
    question: "Comment écrire mes mots-clés pour ne rater aucune bonne affaire ?",
    answer: "Vinted ne montre que les annonces qui contiennent TOUS vos mots-clés. Un mot de trop, et une bonne affaire passe à travers les mailles. Exemple : avec « Pultomine Finger colleron », une annonce titrée « Veste Pultomine Finger » est ratée, parce que « colleron » n'y est pas.\n\nLes bons réflexes : 1 ou 2 mots seulement, le modèle ou la marque ; la taille, l'état et le prix se règlent dans les autres cases ; si le nom s'écrit de plusieurs façons (« North Face », « Northface »), créez une recherche par façon.\n\nLes annonces mal rédigées sont souvent les meilleures affaires (jusqu'à 3 fois moins chères). Selio tolère une faute de frappe par mot de 5 lettres ou plus quand il vérifie le titre (« Pulltomine », « Pultomin » sont retenus).",
    keywords: ["mots-clés", "mot clé", "filtre", "rater", "faute", "orthographe", "mal écrit", "recherche", "pultomine", "astuce"],
    link: { label: "Mes recherches", href: "/bot/recherches" },
  },
  {
    id: "migration-vtools",
    categoryId: "achats",
    question: "Comment importer mes recherches depuis V-Tools ?",
    answer: "V-Tools ne fournit pas de fichier d'export. Dans V-Tools, ouvrez chaque recherche et copiez son lien Vinted (il commence par « vinted.fr/catalog »). Dans Selio Bot › Recherches (filtres), touchez « Importer », ouvrez « Vous venez de V-Tools ? », collez vos liens (un par ligne, avec un nom devant si vous voulez : « Nike TN : » puis le lien) puis « Lire les liens ». Selio montre l'aperçu ; rien n'est créé avant votre confirmation.",
    keywords: ["v-tools", "vtools", "migration", "importer", "filtres", "autre bot", "changer d'outil", "liens"],
    link: { label: "Mes recherches", href: "/bot/recherches" },
  },
  {
    id: "cout-reel-achat",
    categoryId: "achats",
    question: "Comment est calculé le coût réel d'un achat ?",
    answer: `Prix de l'article + port + protection acheteurs, réglée par défaut à ${eur(BUYER_FEES.fixedCents)} + ${pct(BUYER_FEES.rate)} du prix (valeurs modifiables dans les réglages de l'achat auto). Ce total sert au calcul de la marge, du bénéfice estimé et des plafonds.`,
    keywords: ["coût", "protection acheteurs", "frais", "port", "total", "prix réel"],
  },
  {
    id: "valider-achat",
    categoryId: "achats",
    question: "Que se passe-t-il quand je valide une affaire ?",
    answer: "« À valider », ce sont les bonnes affaires (75/100 ou plus) qui attendent VOTRE décision : ce n'est pas l'achat automatique (autocop), rien n'est acheté sans votre clic. Quand vous cliquez « Acheter », les contrôles s'exécutent (prix maximal, budget, plafond du jour, doublon, marge positive), puis Selio Cloud achète l'article dans les 30 secondes avec le porte-monnaie Vinted de votre compte Achat. Si votre banque demande une validation, vous la recevez sur votre téléphone.\n\nPour essayer sans argent réel, cochez « Mode simulation » en bas à gauche des pages du bot : tout se passe pareil, mais aucun paiement ni commande n'a lieu.",
    keywords: ["valider", "à valider", "acheter", "un clic", "contrôles", "historique"],
    link: { label: "À valider", href: "/app/purchase" },
  },
  {
    id: "achat-auto",
    categoryId: "achats",
    question: "Comment fonctionne l'achat auto ?",
    answer: `Il est désactivé par défaut. Une fois activé, chaque analyse de Selio Bot peut acheter seule les affaires au-dessus de votre seuil (par défaut ${AUTO_BUY.threshold}/100), dans la limite d'un plafond par jour (${eur(AUTO_BUY.dailyCapCents)}) et d'un prix maximal par article (${eur(AUTO_BUY.maxItemCents)}), port et frais inclus, avec une marge positive et sans doublon. Vous pouvez annuler pendant un délai (${AUTO_BUY.cancelWindowMinutes} minutes par défaut). Seul un compte Achat est utilisé, jamais un compte Vente ou Perso.`,
    keywords: ["achat auto", "automatique", "acheter seul", "seuil", "plafond", "annuler"],
    link: { label: "Achat auto", href: "/app/auto-buy" },
  },
  {
    id: "achat-reel",
    categoryId: "achats",
    question: "Selio achète-t-il réellement sur Vinted ?",
    answer: "Non, pas aujourd'hui. Il n'existe pas d'API acheteur officielle : chaque achat, validé à la main ou automatique, est simulé de bout en bout et marqué comme tel. L'achat réel est désactivé par conception et ne peut pas être activé depuis l'interface. Rien n'est jamais payé à votre insu.",
    keywords: ["achat réel", "payer", "paiement", "vraiment acheter", "simulé", "argent"],
  },
  {
    id: "analyse-revendeurs",
    categoryId: "achats",
    question: "À quoi sert Selio Track (l'analyse du marché) ?",
    answer: "Elle montre qui vend le plus, dans quelles niches, à quel prix et à quel rythme, et fait ressortir les niches à forte demande et peu concurrencées, sur lesquelles lancer une recherche dans Selio Bot. Track analyse et identifie ; il n'achète pas. L'analyse ne retient que des annonces réellement observées et reste vide tant qu'il n'y en a pas. Les chiffres d'affaires sont des estimations ; aucune donnée privée des vendeurs n'est consultée.",
    keywords: ["revendeurs", "concurrents", "niches", "marché", "top vendeurs", "tendances", "track", "sourcing", "resell track"],
    link: { label: "Selio Track", href: "/track" },
  },

  // ---- Messagerie, négociation et marges ---------------------------------
  {
    id: "envoi-messages",
    categoryId: "messagerie",
    question: "Les messages partent-ils automatiquement ?",
    answer: "Par défaut, non : chaque brouillon est relu, puis envoyé par vous. Avec un compte Vinted, aucun envoi automatique n'existe : Selio prépare le texte, l'extension l'insère dans le champ de réponse et vous cliquez sur Envoyer. Un message n'est jamais affiché « envoyé » avant la confirmation du connecteur.",
    keywords: ["envoyer", "envoyés", "tout seuls", "automatique", "message", "brouillon", "réponse", "envoi", "partent seuls"],
    link: { label: "Messagerie", href: "/app/messages" },
  },
  {
    id: "decision-offre",
    categoryId: "messagerie",
    question: "Comment Selio décide-t-il de la réponse à une offre ?",
    answer: "Une politique fixe décide, à partir de la remise maximale que l'IA a fixée pour cet article (ou 0 % si vous l'avez désactivée). Une offre au-dessus du prix plancher et dans la remise maximale est acceptée ; sinon, Selio contre-propose en descendant d'un pas depuis le prix affiché, sans passer sous le plancher ni sous la remise maximale. Au-delà du nombre de contre-propositions autorisé, l'offre vous est confiée. Hors des horaires autorisés, la réponse attend la prochaine plage.",
    keywords: ["offre", "contre-proposition", "accepter", "refuser", "négociation", "décision", "acheteur"],
  },
  {
    id: "regles-marge",
    categoryId: "automatisation",
    question: "Où régler mes marges et ma négociation ?",
    answer: `Dans Automatisation › Négociation automatique, un parcours en ${10} étapes, de la plus simple à la plus avancée. D'abord la remise décidée par l'IA : pour chaque article, elle analyse le prix du marché, l'ancienneté, les vues, les favoris et votre marge, puis fixe la remise maximale (0 à 40 %) ; Selio y descend petit à petit, contre-offre après contre-offre. Désactivée, Selio ne baisse jamais. Ensuite vos garde-fous (marge minimale), les lots, les messages (contre-offre, offre finale, acceptation, repli) et les délais d'envoi. Chaque étape montre, à droite, une conversation d'exemple. Il n'y a plus de barème à régler à la main : l'IA décide la remise et rédige les messages, votre prix plancher et votre marge minimale restent des garde-fous. Seuls le propriétaire et les administrateurs peuvent modifier ces réglages.`,
    keywords: ["marge", "négociation", "règles", "remise", "paliers", "tranche de prix", "contre-offre", "offre finale", "réglages vente"],
    link: { label: "Négociation automatique", href: "/app/automatisation/negociation" },
  },
  {
    id: "calcul-marge",
    categoryId: "messagerie",
    question: "Comment la marge est-elle calculée ?",
    answer: "Marge brute = prix de vente − frais plateforme vendeur − port à charge du vendeur − autres coûts − (prix d'achat + frais d'acquisition). Les montants sont calculés en centimes entiers. Ce n'est pas un bénéfice net : ni impôts, ni cotisations, ni frais fixes n'y sont déduits.",
    keywords: ["marge", "bénéfice", "calcul", "rentabilité", "gain", "formule"],
  },
  {
    id: "prix-plancher",
    categoryId: "messagerie",
    question: "Qu'est-ce que le prix plancher ?",
    answer: "Le prix en dessous duquel Selio n'accepte jamais une offre. Il est suggéré à partir du coût d'acquisition, du port à votre charge et de vos marges minimales : le plus élevé entre « coût + marge minimale en euros » et « coût ÷ (1 − taux de marge minimal − frais vendeur) ». Un plancher saisi à la main sur un article reste prioritaire. Il n'est jamais révélé à l'acheteur.",
    keywords: ["plancher", "prix minimum", "prix mini", "plus bas", "seuil de prix"],
  },
  {
    id: "automatisations",
    categoryId: "automatisation",
    question: "Que contient l'onglet Automatisation ?",
    answer: `Cinq blocs (messages aux favoris, réponse automatique, négociation automatique, relances, message après la vente), chacun avec son état réel, et la gestion de stock intelligente pour les republications. Bordereaux automatiques, message de finalisation et relance du colis ne sont pas encore automatiques. Le journal des tâches garde les règles : ${Object.values(RULE_KIND_LABELS).map((l) => l.charAt(0).toLowerCase() + l.slice(1)).join(", ")}. Chacune a des horaires (par défaut de ${SCHEDULE.startHour} h à ${SCHEDULE.endHour} h), des limites (${LIMITS.maxPerDay} actions par jour, ${LIMITS.maxPerCustomerPerDay} par acheteur, ${LIMITS.minMinutesBetweenActions} minutes entre deux actions par défaut) et une validation humaine activée par défaut ; un bouton met tout en pause. L'automatisation complète (par l'extension, navigateur ouvert, ouverte à tous pendant la bêta ; ou par Selio Cloud, ordinateur éteint) coupe cette validation pour la réponse et la négociation, après votre accord. Les comptes Perso ne sont jamais concernés.`,
    keywords: ["automatisation", "règle", "relance", "automatique", "pause", "baisse de prix", "programmer"],
    link: { label: "Automatisation", href: "/app/automatisation" },
  },
  {
    id: "apres-vente",
    categoryId: "automatisation",
    question: "Que fait l'après-vente automatique ?",
    answer: "Aujourd'hui, une seule étape est automatique : le message de remerciement envoyé à l'acheteur dès la vente. Vous l'activez et le modifiez dans Automatisation › Après-vente ; il part par la règle « Message après-vente ».\n\nBientôt disponible : la génération automatique des bordereaux (l'interrupteur est déjà visible, grisé), le message après la finalisation et la relance du colis au point relais. En attendant, l'extension Selio ouvre vos bordereaux un par un sur la page « Commandes à expédier » de Vinted.",
    keywords: ["après-vente", "bordereau", "étiquette", "imprimer", "impression", "relance", "colis", "point relais", "remerciement", "merci"],
    link: { label: "Après-vente", href: "/app/automatisation/apres-vente" },
  },
  {
    id: "stock-automatique",
    categoryId: "automatisation",
    question: "Qu'est-ce que le stock automatique ?",
    answer: "Pour les articles que vous revendez souvent à l'identique. Dans Automatisation › Stock automatique, répondez Oui à « Remettre en ligne les articles vendus ? », choisissez un compte Vinted et cochez les articles. Dès qu'un article coché se vend, Selio crée le même article (photos, titre, description, prix) et le publie sur le même compte, par l'extension (navigateur ouvert) ou Selio Cloud. Le nouvel article reste coché pour la vente suivante.\n\nRéglé sur Non par défaut. Un article sans photo ou sans prix n'est pas remis en ligne ; les comptes Perso et Achat ne sont jamais concernés.",
    keywords: ["stock automatique", "remise en ligne", "remettre en ligne", "relister", "republier", "quantité", "vendu"],
    link: { label: "Stock automatique", href: "/app/automatisation/stock" },
  },
  {
    id: "messages-favoris",
    categoryId: "automatisation",
    question: "À quoi servent les messages aux favoris ?",
    answer: `Quand un acheteur ajoute un de vos articles en favori, Vinted vous prévient, et vous pouvez lui écrire ou lui faire une offre. Selio regarde vos nouveaux favoris toutes les ${AUTOMATION.favorites.cadenceMinutes} minutes et écrit à l'acheteur, avec une petite remise si vous le voulez (par défaut ${pct(AUTOMATION.favorites.offerRate)}). Au plus ${AUTOMATION.favorites.maxMessagesPerBuyerPer24h} messages par acheteur sur 24 heures, et jamais si vous avez déjà une conversation avec lui sur cet article. L'offre ne descend jamais à plus de ${pct(VINTED_OFFER_MAX_DISCOUNT_RATE)} sous le prix affiché (règle de Vinted), ni sous votre prix plancher. Cette fonction attend encore la lecture des favoris sur Vinted : aucun message n'est envoyé pour l'instant. La réponse automatique, elle, répond aux questions courantes (disponibilité, taille, état, envoi, lot) à partir de la fiche de l'article. Par type d'article (Automatisation › Messages aux favoris › Par type d'article) : pour chaque type de votre dressing, homme et femme séparés, écrire ou non, avec une remise et un message propres.`,
    video: { src: "/tutos/messages-favoris.mp4", poster: "/tutos/messages-favoris.jpg", seconds: 24 },
    keywords: ["favori", "favoris", "like", "coeur", "relance", "réponse automatique", "question", "répondre"],
    link: { label: "Messages aux favoris", href: "/app/automatisation/favoris" },
  },

  // ---- Stock, commandes et analyses --------------------------------------
  {
    id: "import-stock",
    categoryId: "gestion",
    question: "Puis-je importer mon stock ?",
    answer: "Oui, par fichiers ou dossier entier, de tout type (CSV, séparateur point-virgule ou virgule, en-têtes en français ou en anglais) depuis Articles et stock › Importer. Un modèle est téléchargeable ; chaque ligne est vérifiée et rien n'est enregistré avant votre confirmation. L'export CSV du stock est aussi disponible.",
    keywords: ["importer", "csv", "excel", "fichier", "stock", "inventaire", "migration"],
    link: { label: "Importer des articles", href: "/app/items/import" },
  },
  {
    id: "statuts-articles",
    categoryId: "gestion",
    question: "Quels sont les statuts d'un article ?",
    answer: "En stock, En vente, Réservé, Vendu et Archivé. Les changements suivent des transitions contrôlées (par exemple, un article vendu revient en stock ou part aux archives, pas directement en vente) et l'historique de chaque article est conservé. Un article lié à une commande ne peut pas être supprimé : archivez-le.",
    keywords: ["statut", "en stock", "en vente", "réservé", "vendu", "archivé", "supprimer un article"],
    link: { label: "Articles et stock", href: "/app/items" },
  },
  {
    id: "filtres-articles",
    categoryId: "gestion",
    question: "Comment trier mes articles (Actifs, Stock, Achats, marge…) ?",
    answer: "Dans Articles & stock, les onglets montrent Tous, Actifs (en ligne), Stock (pas encore en ligne), Réservés, Vendus et Archivés. « Achats » garde les articles achetés avec Selio. La marge se filtre en Marge positive ou Marge négative (vendu sous ce qu'il vous a coûté). Les listes Catégorie et Marque ne proposent que ce que vous avez vendu ou avez dans votre dressing.",
    keywords: ["filtre", "actifs", "stock", "réservé", "vendu", "archivé", "achats", "marge négative", "marge positive", "catégorie", "marque"],
    link: { label: "Articles et stock", href: "/app/items" },
  },
  {
    id: "analyse-boutique",
    categoryId: "dressing",
    question: "Où voir l'analyse de ma boutique ?",
    answer: "Dans Analyses : vos ventes sur la période choisie (et l'écart avec la période d'avant), le chiffre d'affaires et la marge (masqués si votre rôle ne voit pas les montants), le panier moyen, le délai moyen pour vendre et la part du stock vendue. Le Dressing intelligent, lui, note chaque annonce en ligne sur 100.",
    keywords: ["analyse", "boutique", "ventes", "chiffre d'affaires", "rotation", "écoulement", "meilleure catégorie"],
    link: { label: "Analyses", href: "/app/analytics" },
  },
  {
    id: "livre-des-recettes",
    categoryId: "gestion",
    question: "Comment tenir mon livre des recettes et mon registre des achats ?",
    answer: "Selio les tient pour vous dans Piloter › Comptabilité. Le livre des recettes liste vos ventes encaissées dans l'ordre des dates : date, référence de la commande, client, nature, montant et mode de règlement. Une vente est encaissée quand la commande est terminée ; un remboursement après encaissement est une ligne négative. Le registre des achats liste vos achats de marchandises (prix d'achat et frais), d'après votre stock.\n\nL'onglet « À déclarer » donne le chiffre d'affaires encaissé par mois et par trimestre, à reporter dans votre déclaration URSSAF de micro-entreprise (vente de marchandises). Les ventes de vos comptes Perso ne sont jamais comptées. Les deux documents se téléchargent en CSV, à ouvrir dans un tableur.\n\nSelio prépare ces chiffres mais n'envoie rien à l'URSSAF ni aux impôts : vérifiez-les avant de déclarer, et renseignez la date d'achat de vos articles pour un registre exact.",
    keywords: ["comptabilité", "livre des recettes", "registre des achats", "urssaf", "déclaration", "micro-entreprise", "chiffre d'affaires", "impôts", "auto-entrepreneur"],
    link: { label: "Comptabilité", href: "/app/comptabilite" },
    animation: { src: "/motion/comptabilite.mp4", poster: "/motion/comptabilite.jpg", seconds: 19, title: "La comptabilité, tenue toute seule" },
  },
  {
    id: "gestion-stock-regles",
    categoryId: "dressing",
    question: "Comment régler la republication par catégorie ?",
    answer: "Ouvrez Gestion de stock intelligente, touchez « + Nouvelle règle », choisissez une catégorie de votre dressing (homme et femme séparés, par exemple « Jean · Femme ») et dites après combien de jours la republier. Le prix de la copie republiée est décidé par l'IA, article par article (jamais sous votre plancher) ; désactivez-le pour republier toujours au même prix. Selio propose aussi des règles toutes prêtes : doudounes après 7 jours, jeans après 14 jours.\n\nLes onglets Republié, Prévu et En attente montrent ce qui se passe, avec le type d'article, le titre, le délai et la raison du prix.",
    video: { src: "/tutos/gestion-stock-regles.mp4", poster: "/tutos/gestion-stock-regles.jpg", seconds: 23 },
    keywords: ["règle", "catégorie", "republier après", "jours", "homme", "femme", "doudoune", "jean", "prix décidé par l'IA", "prévu", "en attente", "republié"],
    link: { label: "Gestion de stock", href: "/app/gestion-stock" },
  },
  {
    id: "multi-plateforme",
    categoryId: "gestion",
    question: "Puis-je vendre sur Leboncoin, Etsy ou eBay avec Selio ?",
    answer: "Bientôt disponible : vendre le même article sur plusieurs plateformes et le retirer partout dès qu'il se vend. Pour l'instant, Selio gère vos ventes Vinted.",
    keywords: ["leboncoin", "etsy", "ebay", "vestiaire", "multi-plateforme", "synchronisation du stock", "plusieurs plateformes"],
    status: "planned",
  },
  {
    id: "commande-automatique",
    categoryId: "gestion",
    question: "Une vente crée-t-elle une commande automatiquement ?",
    answer: "Non : une commande n'est jamais créée à l'envoi d'un message. Vous confirmez la vente depuis la conversation ou la page Commandes. Si une commande existe déjà pour cet article et ce client le même jour, elle est réutilisée (aucun doublon). La commande fige le coût d'acquisition et calcule la marge brute.",
    keywords: ["commande", "vente", "doublon", "créer une commande", "vendu"],
    link: { label: "Commandes", href: "/app/orders" },
  },
  {
    id: "bordereau-expedition",
    categoryId: "gestion",
    question: "Selio génère-t-il le bordereau d'expédition ?",
    answer: "Pas encore : la génération automatique des bordereaux est bientôt disponible. Le bordereau reste fourni par Vinted ; l'extension Selio vous aide à les ouvrir un par un sur la page « Commandes à expédier ». Selio suit l'expédition (transporteur, numéro de suivi, statut).",
    keywords: ["bordereau", "expédition", "étiquette", "colis", "livraison", "suivi", "transporteur"],
  },
  {
    id: "calcul-analyses",
    categoryId: "gestion",
    question: "Comment sont calculées les analyses ?",
    answer: "Depuis vos commandes et votre stock, sans aucun chiffre aléatoire. Chiffre d'affaires = prix de vente des commandes payées, expédiées, livrées ou terminées ; taux de marge = marge brute ÷ chiffre d'affaires ; panier moyen = chiffre d'affaires ÷ nombre de ventes ; rotation = jours moyens entre l'achat et la vente. Les conventions sont rappelées en bas de la page Analyses, exportable en CSV.",
    keywords: ["analyses", "chiffre d'affaires", "statistiques", "rotation", "panier moyen", "indicateurs", "kpi"],
    link: { label: "Analyses", href: "/app/analytics" },
  },
  {
    id: "fiches-clients",
    categoryId: "gestion",
    question: "Quelles informations Selio garde-t-il sur mes clients ?",
    answer: "Des fiches minimales : pseudo, ville facultative, notes et tags, avec l'historique des conversations et des commandes. Deux fiches en double peuvent être fusionnées. Aucune donnée superflue n'est demandée.",
    keywords: ["clients", "acheteurs", "fiche client", "crm", "fusionner", "historique"],
    link: { label: "Clients", href: "/app/customers" },
  },

  // ---- Équipe, comptes et accès ------------------------------------------
  {
    id: "roles-equipe",
    categoryId: "equipe",
    question: "Quels sont les rôles et que permettent-ils ?",
    answer: "Cinq rôles. Titulaire (le propriétaire) : tout, y compris l'abonnement, l'achat réel et la suppression définitive. Administrateur : les réglages, les membres, les comptes connectés, les automatisations et les exports. Exécuteur : le travail du quotidien (articles, messages, commandes, IA, bonnes affaires), sans les finances (prix d'achat, marges, chiffre d'affaires et facturation lui sont masqués) ni les réglages. Contributeur photos : consulte les articles, ajoute des photos et lance le générateur, l'annonce restant en brouillon. Lecture seule : consulte articles, ventes, finances et analyses sans rien modifier ni envoyer, par exemple pour le comptable. La matrice complète « qui peut faire quoi » est dans Paramètres › Comptes et accès.",
    keywords: ["rôles", "titulaire", "propriétaire", "administrateur", "exécuteur", "opérateur", "contributeur photos", "lecture seule", "droits", "permissions"],
    link: { label: "Comptes et accès", href: "/app/settings/access" },
  },
  {
    id: "inviter-membre",
    categoryId: "equipe",
    question: "Comment inviter quelqu'un dans mon équipe ?",
    answer: `Dans Paramètres › Comptes et accès, saisissez son email et choisissez son rôle ; le propriétaire et les administrateurs peuvent inviter. Le nombre de personnes dépend de l'offre : ${Q.starter.members} personne avec ${P.starter}, jusqu'à ${Q.pro.members} avec ${P.pro} (et pendant l'essai), jusqu'à ${Q.agence.members} avec ${P.agence}, qui ajoute les rôles d'équipe.\n\nLa personne reçoit un email avec un lien valable 7 jours, à usage unique, pour choisir son nom et son mot de passe ; elle est connectée directement dans l'organisation. Quelqu'un qui a déjà un compte Selio garde son mot de passe et retrouve l'organisation en se connectant. Si aucun email ne peut partir (service d'email pas encore branché), Selio affiche un lien d'invitation à copier et à lui envoyer vous-même.`,
    keywords: ["inviter", "ajouter un membre", "collaborateur", "équipe", "employé", "invitation"],
    link: { label: "Comptes et accès", href: "/app/settings/access" },
  },
  {
    id: "transfert-proprietaire",
    categoryId: "equipe",
    question: "Peut-on changer de propriétaire ou retirer un membre ?",
    answer: "Oui. Le rôle propriétaire ne s'attribue pas par invitation : invitez la personne, puis nommez-la propriétaire. Seul un propriétaire peut nommer, changer ou retirer un propriétaire, et personne ne peut retirer son propre accès ni abaisser son propre rôle. Un membre retiré perd l'accès immédiatement : ses sessions ouvertes sont fermées.",
    keywords: ["propriétaire", "transférer", "retirer", "supprimer un membre", "départ", "changer de rôle"],
  },
  {
    id: "journal-audit",
    categoryId: "equipe",
    question: "Peut-on savoir qui a fait quoi ?",
    answer: "Oui. Les actions sensibles (connexion, membres, règles, jetons, comptes connectés, exports, suppression) sont inscrites dans le journal d'audit, consultable dans Paramètres › Sécurité, sans contenu de message ni secret.",
    keywords: ["journal", "audit", "historique", "traçabilité", "qui a fait", "activité"],
    link: { label: "Paramètres › Sécurité", href: "/app/settings/security" },
  },
  {
    id: "acces-ou-comptes-vinted",
    categoryId: "equipe",
    question: "Quelle différence entre les accès Selio et les comptes Vinted ?",
    answer: "Les accès concernent l'application : chaque personne a son propre identifiant Selio et un rôle dans l'organisation. Les comptes Vinted sont les boutiques reliées à Selio (Vente, Achat, Perso), gérées dans le menu Comptes. Un membre travaille sur tous les comptes Vinted de l'organisation, dans les limites de son rôle.",
    keywords: ["accès", "comptes vinted", "différence", "identifiant", "boutique", "utilisateur"],
  },

  // ---- Tarifs et abonnement ----------------------------------------------
  {
    // Identifiant conservé (ancre /faq#essai-decouverte partagée) : l'essai de 14 jours remplace l'offre Découverte.
    id: "essai-decouverte",
    categoryId: "tarifs",
    question: `Comment fonctionne l'essai gratuit de ${TRIAL_DAYS} jours ?`,
    answer: `C'est un essai gratuit de ${TRIAL_DAYS} jours, un seul choix de durée, avec toutes les fonctions et les limites de l'offre ${P.pro}. Aucune carte bancaire n'est demandée à l'inscription et rien n'est débité pendant l'essai. À la fin, vous choisissez ${P.starter}, ${P.pro} ou ${P.agence}, ou vous arrêtez sans frais. Tant que le paiement n'est pas activé, aucune carte n'est demandée : à la fin de l'essai, le compte passe en accès de base, « en attente du paiement », et vos données sont conservées.`,
    keywords: ["essai", "gratuit", "14 jours", "deux semaines", "tester", "carte bancaire", "période d'essai", "découverte"],
    link: { label: "Voir les tarifs", href: "/tarifs" },
  },
  {
    id: "starter-pro-ou-agence",
    categoryId: "tarifs",
    question: `Quelle différence entre ${P.starter}, ${P.pro} et ${P.agence} ?`,
    answer: `${P.starter} : ${Q.starter.connections} compte Vinted, ${num(Q.starter.aiRequestsPerMonth)} réponses de mon IA perso par mois, tous les modules de gestion (stock, dressing, messagerie, commandes, marges). ${P.pro} : jusqu'à ${Q.pro.connections} comptes et ${Q.pro.members} personnes, Track essentiel, relance après 24 h proposée, ${Q.pro.studioListingsPerMonth} annonces Studio et ${Q.pro.wornPhotosPerMonth} photos portées par mois, ${num(Q.pro.aiRequestsPerMonth)} réponses. ${P.agence} : jusqu'à ${Q.agence.connections} comptes et ${Q.agence.members} personnes, Track complet, relance automatique, Cloud inclus, rôles d'équipe, ${Q.agence.studioListingsPerMonth} annonces Studio et ${Q.agence.wornPhotosPerMonth} photos portées par mois, ${num(Q.agence.aiRequestsPerMonth)} réponses, migration assistée et support prioritaire. Plus de ${Q.agence.connections} comptes : sur devis.`,
    keywords: ["différence", "starter", "pro", "agence", "choisir une offre", "comparer", "formule", "plan"],
    link: { label: "Comparer les offres", href: "/tarifs" },
  },
  {
    id: "quotas-filiales",
    categoryId: "tarifs",
    question: "Quels sont les quotas de Studio, Track et Cloud selon l'offre ?",
    answer: `Studio, Track et Selio Cloud ont chacun leur compteur, remis à zéro le 1er du mois. Studio : ${Q.pro.studioListingsPerMonth} annonces et ${Q.pro.wornPhotosPerMonth} photos portées par mois avec ${P.pro}, ${Q.agence.studioListingsPerMonth} annonces et ${Q.agence.wornPhotosPerMonth} photos portées avec ${P.agence} ; Studio n'est pas inclus dans ${P.starter}. Track : ${Q.pro.trackFiltersFollowed} filtres suivis, ${Q.pro.trackScansPerMonth} scans de niche et ${Q.pro.trackPhotoSearchesPerMonth} recherches par photo par mois, ${Q.pro.trackHistoryMonths} mois d'historique avec ${P.pro} ; ${Q.agence.trackFiltersFollowed} filtres, ${Q.agence.trackScansPerMonth} scans, ${Q.agence.trackPhotoSearchesPerMonth} recherches et ${Q.agence.trackHistoryMonths} mois avec ${P.agence}. Selio Cloud (fonctionnalité de Selio Manager) : inclus dans ${P.agence}, en option pour ${P.starter} et ${P.pro}. La page Mon utilisation affiche une barre par compteur et prévient à 80 %.`,
    keywords: ["quota", "quotas", "studio", "track", "cloud", "annonces par mois", "photos portées", "scans", "recherches par photo", "compteur", "80 %"],
    link: { label: "Mon utilisation", href: "/app/settings/billing" },
  },
  {
    id: "compte-supplementaire",
    categoryId: "tarifs",
    question: "Puis-je acheter un compte Vinted supplémentaire à la carte ?",
    answer: `Non. Le nombre de comptes Vinted est fixé par l'offre : ${Q.starter.connections} avec ${P.starter}, ${Q.pro.connections} avec ${P.pro}, ${Q.agence.connections} avec ${P.agence}. Pour en ajouter, on change d'offre. Au-delà de ${Q.agence.connections} comptes, Selio établit un devis.`,
    keywords: ["compte supplémentaire", "à la carte", "acheter un compte", "plus de comptes", "devis", "onzième compte"],
    link: { label: "Voir les tarifs", href: "/tarifs" },
  },
  {
    id: "prix-indicatifs",
    categoryId: "tarifs",
    question: "Les prix affichés sont-ils définitifs ?",
    answer: "Non. Les montants de la page Tarifs sont indicatifs et peuvent évoluer avant l'ouverture des abonnements ; ils vivent dans une configuration, pas dans les écrans. Aucun paiement n'est encaissé à ce stade.",
    keywords: ["prix", "tarif", "combien ça coûte", "coût", "définitif", "indicatif", "mensuel", "par mois", "montant"],
    link: { label: "Voir les tarifs", href: "/tarifs" },
  },
  {
    id: "engagement",
    categoryId: "tarifs",
    question: "Y a-t-il un engagement ?",
    answer: "Les offres sont mensuelles, sans engagement, résiliables à tout moment : l'abonnement s'arrête à la fin de la période en cours. L'annuel coûte 10 mois (2 mois offerts). Les conditions définitives seront publiées à l'ouverture des abonnements.",
    keywords: ["engagement", "résilier", "résiliation", "durée", "sans engagement", "contrat", "mensuel", "annuel", "deux mois offerts"],
  },
  {
    id: "offre-fondateurs",
    categoryId: "tarifs",
    question: "Qu'est-ce que l'offre fondateurs ?",
    answer: `Pour les 50 premiers clients : −30 % pendant 6 mois sur ${P.pro} et ${P.agence}, et un mois offert sur ${P.starter}. Les montants restent indicatifs tant que les abonnements ne sont pas ouverts.`,
    keywords: ["fondateurs", "premiers clients", "réduction", "remise", "promotion", "lancement", "-30 %"],
    link: { label: "Voir les tarifs", href: "/tarifs" },
  },
  {
    id: "limite-plan",
    categoryId: "tarifs",
    question: "Que se passe-t-il si j'atteins une limite de mon offre ?",
    answer: "La page Mon utilisation (Paramètres › Abonnement et consommation) affiche chaque compteur en pourcentage, avec une alerte à 80 %. À la limite, l'action concernée (ajouter un compte Vinted, inviter une personne, créer un article, demander une réponse à mon IA perso, générer une annonce Studio) est bloquée proprement, avec un message qui explique la limite. Aucune facturation surprise.",
    keywords: ["limite", "quota", "dépassement", "bloqué", "plafond", "consommation", "alerte", "80 %"],
    link: { label: "Mon utilisation", href: "/app/settings/billing" },
  },
  {
    id: "paiement",
    categoryId: "tarifs",
    question: "Comment se passe le paiement ?",
    answer: "Le paiement passe par Stripe, sur sa page de paiement sécurisée (carte, Apple Pay, Google Pay et les autres moyens proposés par Selio) : aucun numéro de carte ne transite par Selio. Tant que le paiement n'est pas activé sur le serveur, vous choisissez votre offre sans carte et rien n'est débité ; à la fin de l'essai, le compte passe en accès de base « en attente du paiement » et l'équipe Selio peut prolonger l'essai. Une fois le paiement activé, la carte est enregistrée pendant l'essai (une vérification de 1 €, aussitôt annulée) puis débitée à chaque échéance à partir de la fin de l'essai ; les factures sont dans Paramètres › Factures. Seul le titulaire gère l'abonnement.",
    keywords: ["paiement", "payer", "carte bancaire", "apple pay", "google pay", "facture", "abonnement", "prélèvement"],
  },

  // ---- Données, sécurité et confidentialité ------------------------------
  {
    id: "stockage-donnees",
    categoryId: "donnees",
    question: "Où sont stockées mes données ?",
    answer: "Dans une base PostgreSQL où chaque organisation est isolée : contrôle d'accès côté serveur et politiques de sécurité par ligne. Les secrets de connexion sont chiffrés (AES-256-GCM) avec une clé conservée hors de la base.",
    keywords: ["données", "stockage", "hébergement", "base de données", "où", "rgpd", "isolation"],
  },
  {
    id: "export-donnees",
    categoryId: "donnees",
    question: "Puis-je exporter mes données ?",
    answer: "Oui, à tout moment et quel que soit le plan : export CSV des articles et des analyses, et export complet au format JSON (articles, clients, conversations et messages, commandes, automatisations et tâches, recherches et affaires, comptes connectés, journal d'audit) dans Paramètres › Export et suppression. Les secrets ne sont jamais exportés. L'export complet est réservé au propriétaire et aux administrateurs.",
    keywords: ["exporter", "export", "télécharger", "sauvegarde", "json", "csv", "récupérer mes données"],
    link: { label: "Export et suppression", href: "/app/settings/data" },
  },
  {
    id: "supprimer-organisation",
    categoryId: "donnees",
    question: "Comment supprimer mon compte et mes données ?",
    answer: "Dans Paramètres › Export et suppression : seul le propriétaire peut supprimer l'organisation, en confirmant son nom. La suppression est définitive ; exportez vos données avant si vous souhaitez les garder.",
    keywords: ["supprimer", "suppression", "effacer", "fermer mon compte", "désinscription", "droit à l'oubli"],
    link: { label: "Export et suppression", href: "/app/settings/data" },
  },
  {
    id: "securite-compte",
    categoryId: "donnees",
    question: "Comment mon compte est-il protégé ?",
    answer: "Mot de passe haché (scrypt, 10 caractères minimum), session par cookie HttpOnly avec expiration glissante de 30 jours, limitation des tentatives de connexion et isolation des organisations en base. Mot de passe oublié : depuis la page de connexion, un lien valable une heure, à usage unique, permet d'en choisir un nouveau et ferme vos autres sessions ; connecté, le mot de passe se change dans Paramètres › Sécurité. L'authentification à deux facteurs n'est pas encore disponible.",
    keywords: ["sécurité", "mot de passe", "piratage", "deux facteurs", "2fa", "protéger", "mot de passe oublié"],
    link: { label: "Paramètres › Sécurité", href: "/app/settings/security" },
  },
  {
    id: "ia-confidentialite",
    categoryId: "donnees",
    question: "Mes messages et mes photos sont-ils envoyés à un service d'IA tiers ?",
    answer: "Aucun fournisseur d'IA tiers n'est intégré. Les photos et les messages passent par le serveur Selio, qui les transmet à mon modèle perso, un modèle privé, par un réseau privé ou une passerelle authentifiée ; votre navigateur ne l'appelle jamais. Les messages des acheteurs sont traités comme des données non fiables : nettoyés, balisés, et toute consigne cachée y est ignorée.",
    keywords: ["confidentialité", "ia", "tiers", "openai", "photos", "messages", "vie privée"],
  },
  {
    id: "duree-conservation",
    categoryId: "donnees",
    question: "Combien de temps les données sont-elles conservées ?",
    answer: `Les durées se règlent par organisation dans Paramètres › Organisation : par défaut ${RETENTION.messages} jours pour les messages, ${RETENTION.auditLogs} jours pour le journal d'audit et ${RETENTION.aiRequests} jours pour l'historique des requêtes IA. En mode connecté, un nettoyage quotidien les applique.`,
    keywords: ["conservation", "durée", "rétention", "combien de temps", "archivage", "purge"],
    link: { label: "Paramètres › Organisation", href: "/app/settings/organisation" },
  },

  // ---- Les filiales Selio -------------------------------------------------
  {
    id: "filiales-selio",
    categoryId: "filiales",
    question: "Quelles sont les filiales de Selio ?",
    answer: "Selio est la marque ; il s'organise en cinq filiales, dans cet ordre. Selio Manager (disponible) : la gestion complète et l'automatisation de votre activité Vinted (stock, dressing, remise en ligne, messages, négociation par IA, relances, commandes, marges, multi-comptes), avec deux fonctionnalités intégrées, Selio Cloud (disponible, ouvert par la configuration du serveur de production) et Selio Agent ; l'automatisation complète marche aussi sans Cloud, par l'extension, navigateur ouvert. Selio Studio (en aperçu) : la création et l'optimisation des annonces par l'IA. Selio Track (en développement) : l'analyse du marché et la recherche d'opportunités. Selio Bot (en aperçu) : la recherche et l'achat d'articles. Selio Compte : les services autour de vos comptes Vinted et l'accompagnement, payés une fois ou sur devis. Selio Cloud et Selio Agent ne sont pas des filiales, et Selio Radar n'existe plus : ses bonnes affaires sont dans Selio Bot.",
    keywords: ["filiales", "gamme", "produits", "manager", "studio", "track", "bot", "compte", "cloud", "agent", "radar", "organisation"],
  },
  {
    id: "cloud-et-agent",
    categoryId: "filiales",
    question: "Selio Cloud et Selio Agent, c'est quoi ?",
    answer: "Deux fonctionnalités intégrées à Selio Manager, pas des produits à part. Selio Cloud fait tourner l'automatisation complète à distance (lecture des messages, réponses, négociation, relances), sans laisser votre ordinateur allumé ; il est disponible, ouvert par la configuration du serveur de production, selon votre offre. Sans Cloud, l'extension fait la même chose tant que votre navigateur est ouvert. Selio Agent sert à déléguer des tâches et des accès à vos collaborateurs et prestataires, pour travailler en équipe, chacun avec son identifiant et son rôle. Selio Manager centralise la gestion et l'automatisation de l'activité Vinted ; Selio Cloud et Selio Agent viennent compléter ses possibilités.",
    keywords: ["cloud", "agent", "agents", "fonctionnalité", "fonctionnalités", "manager", "ordinateur éteint", "équipe", "délégation", "prestataire", "collaborateur"],
  },
  {
    id: "manager-ou-bot",
    categoryId: "filiales",
    question: "Quelle différence entre Selio Manager et Selio Bot ?",
    answer: "Selio Manager gère et automatise votre compte vendeur : republication, messages, négociation, relances et marges. Selio Bot recherche, détecte et achète : il surveille les annonces selon vos critères, note les bonnes affaires sur 100, estime le prix de revente et la marge possible, vous alerte et achète en un clic ou automatiquement, dans vos limites de dépenses. Ce que Selio Bot achète arrive ensuite dans le stock de Selio Manager, avec son prix d'achat.",
    keywords: ["différence", "manager", "bot", "négociation", "relances", "acheter", "achat", "bonnes affaires", "automatisation"],
  },
  {
    id: "track-ou-bot",
    categoryId: "filiales",
    question: "Quelle différence entre Selio Track et Selio Bot ?",
    answer: "Selio Track analyse le marché et identifie les opportunités : niches, suivi du marché, produits similaires, prix de revente estimés, pour décider avant d'acheter ou de vendre. Il n'achète rien. Selio Bot recherche et achète : il surveille les annonces de vos recherches, note chaque bonne affaire sur 100 et achète en un clic ou automatiquement, dans vos limites.",
    keywords: ["différence", "track", "bot", "marché", "niches", "opportunités", "acheter", "achat", "sourcing"],
  },
  {
    id: "studio-ou-generateur",
    categoryId: "filiales",
    question: "Selio Studio remplace-t-il le générateur d'annonces ?",
    answer: "Selio Studio, c'est le générateur d'annonces : la création et l'optimisation des annonces par l'IA. Vos photos deviennent une annonce complète (titre optimisé, description détaillée, attributs, prix), article après article, avec l'historique des annonces générées et ce qui performe. Le bouton « Générer une annonce » du menu y mène directement.",
    keywords: ["studio", "générateur", "remplacer", "différence", "annonces optimisées"],
  },
  {
    id: "selio-track",
    categoryId: "filiales",
    question: "Qu'est-ce que Selio Track ?",
    answer: `Selio Track, c'est l'analyse du marché et la recherche d'opportunités : analyse des niches (score par marque et catégorie), suivi du marché par filtres, produits similaires et estimation des prix de revente par photo, pour décider avant d'acheter ou de vendre. Track analyse et identifie ; il n'achète pas (c'est le rôle de Selio Bot). Statistiques seulement : aucune annonce republiée, aucun pseudo gardé. Réservé aux offres ${P.pro} (${Q.pro.trackFiltersFollowed} filtres, ${Q.pro.trackScansPerMonth} scans et ${Q.pro.trackPhotoSearchesPerMonth} recherches par photo par mois, ${Q.pro.trackHistoryMonths} mois d'historique) et ${P.agence} (${Q.agence.trackFiltersFollowed} filtres, ${Q.agence.trackScansPerMonth} scans, ${Q.agence.trackPhotoSearchesPerMonth} recherches, ${Q.agence.trackHistoryMonths} mois). Il est en développement.`,
    keywords: ["track", "resell track", "sourcing", "suivre", "revendeurs", "concurrents", "comptes suivis", "marché", "opportunités"],
    status: "planned",
  },
  {
    id: "track-en-clair",
    categoryId: "filiales",
    question: "Selio Track expliqué simplement : à quoi sert chaque outil ?",
    answer: [
      "Filtres suivis : une recherche Vinted que Selio regarde pour vous toutes les 2 heures (par exemple « jean Levi's femme, taille 38 »). Vous voyez si le prix monte ou baisse et combien d'annonces partent ; chaque filtre dit en une phrase si c'est le bon moment pour vendre.",
      "Scan de niche : une note sur 100 pour une marque dans une catégorie. Au-dessus de 70, ça se vend bien ; en dessous de 40, évitez d'en acheter pour revendre.",
      "Recherche par photo : prenez un article en photo, Selio reconnaît la marque, le type et l'état, et donne son prix de revente, avant même de l'acheter.",
      "Flux des ventes : ce qui vient de se vendre, par marque et catégorie, avec le prix habituel, sans jamais montrer de vendeur.",
      "Vendeurs concurrents : bientôt disponible (la loi sur les données personnelles doit d'abord être vérifiée).",
    ].join("\n\n"),
    keywords: ["track", "filtre", "niche", "scan", "photo", "flux des ventes", "concurrents", "expliqué", "simple", "c'est quoi"],
    link: { label: "Ouvrir Track", href: "/track" },
  },
  {
    id: "selio-cloud",
    categoryId: "filiales",
    question: "Qu'est-ce que Selio Cloud ?",
    answer: `Selio Cloud fait partie de Selio Manager. Il répond à vos acheteurs à votre place, même quand votre ordinateur est éteint : il lit vos messages Vinted, répond, négocie dans vos marges et relance, de 8 h à 23 h. Il est inclus dans l'offre ${P.agence} et proposé en option avec ${P.pro} ; il est disponible, ouvert par la configuration du serveur de production. Sans Cloud, la même chose marche par l'extension, tant que votre navigateur est ouvert : l'automatisation complète par l'extension est ouverte à tous pendant la bêta, après l'accord.`,
    keywords: ["cloud", "serveur", "ordinateur éteint", "24h/24", "en continu", "sans extension", "à distance"],
  },
  {
    id: "cloud-comment-ca-marche",
    categoryId: "filiales",
    question: "Comment démarrer avec Selio Cloud ?",
    answer: "Trois étapes. 1. Accepter l'accord : vous lisez les risques et vous acceptez, une seule fois. 2. Connecter le compte Vinted : vous vous connectez vous-même à Vinted dans une fenêtre sécurisée ; Selio ne voit jamais votre mot de passe. 3. Selio répond et négocie tout seul : votre ordinateur peut rester éteint.\n\nChaque compte affiche son état : « Actif » (Selio répond), « En pause » avec la raison (par vous, ou après un avertissement de Vinted : vérifiez le compte puis reprenez), ou « Connexion à refaire » (reconnectez-vous). Vous pouvez tout arrêter à tout moment.",
    keywords: ["cloud", "démarrer", "étapes", "accord", "connecter", "actif", "en pause", "connexion à refaire", "comment ça marche"],
    link: { label: "Selio Cloud", href: "/cloud" },
  },
  {
    id: "rythme-ajuste",
    categoryId: "automatisation",
    question: "Pourquoi Selio ralentit-il un compte après un avertissement de Vinted ?",
    answer: `Si Vinted affiche un CAPTCHA, un avertissement, un blocage ou « trop de requêtes », Selio met le compte en pause et vous prévient. Il ne réessaie jamais tout seul. Quand vous reprenez, Selio ralentit ce compte : les délais entre deux messages, entre deux actions et entre deux lectures des favoris sont doublés pendant ${PACING_ADJUST_DAYS} jours. Un nouvel avertissement les double encore. Après ${PACING_ADJUST_DAYS} jours sans avertissement, le rythme revient peu à peu à la normale. La ligne « Rythme ajusté automatiquement après un avertissement de Vinted » vous dit jusqu'à quand.`,
    keywords: ["rythme", "ralentir", "ralenti", "avertissement", "captcha", "trop de requêtes", "délai", "doublé", "pause"],
    link: { label: "Comptes Cloud", href: "/cloud/comptes" },
  },
  {
    id: "beta-selio",
    categoryId: "tarifs",
    question: "Comment fonctionne la bêta de Selio ?",
    answer: `Avec le code bêta saisi à l'inscription, vous avez ${BETA_DAYS === 30 ? "un mois" : `${BETA_DAYS} jours`} d'accès à l'offre ${P[BETA_PLAN]} (tout est débloqué), sans carte bancaire. Une facture à 0 € est créée. Vous êtes prévenu une semaine avant la fin, puis la veille. À la fin du mois, si aucun moyen de paiement n'est ajouté, l'application se bloque (sauf l'abonnement, les factures et l'export de vos données) ; vos données sont conservées et tout se débloque dès que vous ajoutez un moyen de paiement.`,
    keywords: ["bêta", "beta", "code", "gratuit", "un mois", "carte bancaire", "bloqué", "fin de la bêta"],
    link: { label: "Abonnement", href: "/app/settings/billing" },
  },
  {
    id: "generateur-compte",
    categoryId: "filiales",
    question: "Qu'est-ce que Selio Compte ?",
    answer: "Selio Compte regroupe les services autour de vos comptes Vinted et l'accompagnement, payés une fois ou sur devis : la création de comptes Vinted, avec différentes options selon les offres ; des comptes préparés ou non préparés ; les commandes en volume, sur devis ; la configuration personnalisée de Selio Manager (étude des besoins, paramètres recommandés) ; l'optimisation des messages aux favoris et de la négociation par IA ; un accompagnement de 30 jours (suivi de l'activité et des ventes) ; et, en cas de restriction, un diagnostic et un accompagnement sur devis, sans promesse de déblocage garanti. Les prix sont sur la page Tarifs ; les demandes passent par la page Contact.",
    keywords: ["selio compte", "selio comptes", "générateur de compte", "nouveau compte", "créer un compte", "création de comptes", "devis", "prestation", "configuration", "accompagnement", "restriction"],
  },
  {
    id: "selio-bot",
    categoryId: "filiales",
    question: "Qu'est-ce que Selio Bot ?",
    answer: "Selio Bot est la filiale de recherche et d'achat d'articles, distincte de Selio Manager : recherche automatisée selon vos critères, surveillance des annonces, alertes, bonnes affaires avec un score d'intérêt sur 100, estimation du prix de revente et du potentiel de marge, limites de dépenses, historique, achat rapide ou automatisé. Il reprend tout ce qui s'appelait Selio Radar. Il est en aperçu, en développement : la lecture en direct est simulée, l'achat réel est désactivé, et l'achat automatique (une option à part) reste désactivé tant qu'aucun connecteur d'achat n'est autorisé.",
    keywords: ["bot", "selio bot", "radar", "selio radar", "recherche", "alertes", "bonnes affaires", "achat rapide", "achat automatique"],
    status: "planned",
  },
  {
    id: "agence-marque-blanche",
    categoryId: "filiales",
    question: "Je travaille en équipe ou en agence : où gérer les accès ?",
    answer: `Dans Selio Agent, la fonctionnalité de Selio Manager pour déléguer des tâches et des accès : l'administrateur, les équipes et les accès (propriétaire, administrateur, opérateur, lecture seule), avec le journal d'audit ; l'offre ${P.agence} accepte jusqu'à ${Q.agence.members} personnes et ${Q.agence.connections} comptes Vinted, avec les rôles d'équipe (${P.pro} : ${Q.pro.members} personnes). Les boutiques clientes et la marque blanche y sont en aperçu, en développement pour les agences et dépôts-vente. Les mêmes accès restent dans Paramètres › Comptes et accès.`,
    keywords: ["agence", "agent", "agents", "équipe", "accès", "administrateur", "dépôt-vente", "marque blanche", "professionnel", "clients", "prestataire"],
    status: "planned",
  },
  {
    id: "global-pays",
    categoryId: "filiales",
    question: "Selio sera-t-il disponible dans d'autres pays et sur d'autres plateformes ?",
    answer: "D'autres pays d'Europe sont en développement, sans date. Pour les plateformes : Selio relie Vinted par l'extension (à titre expérimental) et range aussi vos comptes Leboncoin, Etsy, Vestiaire Collective et eBay dans « Comptes ». Quand un article est vendu sur l'une, Selio le retire des autres : Etsy par son API officielle quand votre boutique est reliée, Vinted par Selio Cloud quand c'est ouvert, et sinon il vous donne le lien de l'annonce à retirer vous-même (Leboncoin et Vestiaire Collective n'ouvrent pas d'API aux particuliers). Selio ne publie rien lui-même sur ces plateformes.",
    keywords: ["pays", "international", "langue", "anglais", "leboncoin", "ebay", "etsy", "shopify"],
    status: "planned",
  },
  ];
}

// ---------------------------------------------------------------------------
// Recherche (sans dépendance) : normalisation, racines, synonymes, score
// ---------------------------------------------------------------------------

/** Groupes de mots équivalents (une question peut employer l'un pour l'autre). */
const SYNONYM_GROUPS: string[][] = [
  ["prix", "tarif", "tarifs", "cout", "coute", "payant", "abonnement", "formule", "plan", "offre", "offres", "facture", "facturation", "mensuel"],
  ["gratuit", "essai", "decouverte", "tester", "essayer"],
  ["fondateurs", "fondateur", "lancement", "promotion", "remise", "reduction"],
  ["ia", "intelligence", "artificielle", "assistant", "ollama", "modele", "robot", "chatgpt", "gpt"],
  ["annonce", "annonces", "listing", "publication", "publier", "poster"],
  ["republier", "republication", "remonter", "relancer", "booster"],
  ["acheter", "achat", "achats", "acquisition"],
  ["affaire", "affaires", "radar", "opportunite", "deal", "pepite"],
  ["supprimer", "suppression", "effacer", "fermer", "desinscrire", "desinscription"],
  ["donnees", "rgpd", "confidentialite", "privee"],
  ["securite", "proteger", "protection", "piratage", "pirate", "2fa"],
  ["message", "messages", "messagerie", "conversation", "discussion", "repondre", "chat"],
  ["equipe", "membre", "membres", "collaborateur", "collegue", "employe", "salarie", "inviter", "invitation"],
  ["role", "roles", "droit", "droits", "permission", "permissions", "acces"],
  ["marge", "benefice", "rentabilite", "gain", "profit"],
  ["negociation", "negocier", "contre", "marchander", "offre"],
  ["extension", "plugin", "chrome", "navigateur", "addon"],
  ["telephone", "mobile", "smartphone", "iphone", "android", "tablette"],
  ["exporter", "export", "telecharger", "sauvegarde", "sauvegarder"],
  ["stock", "inventaire", "article", "articles", "produit", "produits"],
  ["commande", "commandes", "expedition", "colis", "bordereau", "livraison", "etiquette"],
  ["photo", "photos", "image", "images"],
  ["automatique", "automatisation", "automatisations", "automatiser", "auto"],
  ["limite", "limites", "quota", "quotas", "plafond", "maximum", "depasser", "depassement"],
  ["filiale", "filiales", "studio", "agent", "agents", "agence", "track", "cloud", "international", "pays"],
  ["affilie", "officiel", "partenaire", "approuve"],
  ["demo", "demonstration", "fictif", "exemple"],
  ["vendre", "vente", "vendeur", "vendu"],
  ["compte", "comptes", "boutique", "profil"],
  ["duree", "durer", "longtemps", "periode", "jours"],
  ["garder", "conserver", "conservation", "retention"],
  ["tutoriel", "tutoriels", "tuto", "guide", "etape", "etapes", "procedure"],
];

/**
 * Mots qui disent la FORME de la question plutôt que son sujet (« combien de temps »,
 * « comment ça marche ») : comptés, mais avec un poids réduit, pour que le sujet l'emporte.
 */
const WEAK_WORDS = ["combien", "temps", "fonctionne", "fonctionnement", "marche", "vraiment", "exactement", "possible", "existe"];
const WEAK_FACTOR = 0.35;
let WEAK: Set<string> | null = null;
function weakTerms(): Set<string> {
  WEAK ??= new Set(WEAK_WORDS.flatMap((w) => helpTokens(w)));
  return WEAK;
}

let SYNONYMS: Map<string, Set<string>> | null = null;
function synonyms(): Map<string, Set<string>> {
  if (SYNONYMS) return SYNONYMS;
  const map = new Map<string, Set<string>>();
  for (const group of SYNONYM_GROUPS) {
    const stems = [...new Set(group.flatMap((w) => helpTokens(w)))];
    for (const s of stems) {
      const set = map.get(s) ?? new Set<string>();
      for (const o of stems) if (o !== s) set.add(o);
      map.set(s, set);
    }
  }
  SYNONYMS = map;
  return map;
}

interface IndexedEntry {
  entry: HelpEntry;
  question: string[];
  keywords: string[];
  answer: string[];
  category: string[];
  normalizedQuestion: string;
  all: Set<string>;
}

const FIELD_WEIGHT = { question: 3, keywords: 2.5, category: 1, answer: 1 } as const;

function buildIndex(entries: readonly HelpEntry[]): { items: IndexedEntry[]; idf: (t: string) => number } {
  const titles = new Map(HELP_CATEGORIES.map((c) => [c.id, c.title]));
  const items = entries.map((entry) => {
    const question = helpTokens(entry.question);
    const keywords = entry.keywords.flatMap(helpTokens);
    const answer = helpTokens(entry.answer);
    const category = helpTokens(titles.get(entry.categoryId) ?? "");
    return { entry, question, keywords, answer, category, normalizedQuestion: normalizeHelpText(entry.question), all: new Set([...question, ...keywords, ...answer, ...category]) };
  });
  const df = new Map<string, number>();
  for (const it of items) for (const t of it.all) df.set(t, (df.get(t) ?? 0) + 1);
  const n = items.length;
  return { items, idf: (t) => Math.log(1 + n / (1 + (df.get(t) ?? 0))) };
}

let INDEX: ReturnType<typeof buildIndex> | null = null;
function index() {
  INDEX ??= buildIndex(helpEntries());
  return INDEX;
}

/** 1 = mot identique ; 0,75 = début de mot (au moins 4 lettres) ; 0 = absent. */
function matchIn(field: string[], term: string): number {
  let best = 0;
  for (const t of field) {
    if (t === term) return 1;
    if (term.length >= 4 && t.length > term.length && t.startsWith(term)) best = Math.max(best, 0.75);
    else if (t.length >= 4 && term.length > t.length && term.startsWith(t) && term.length - t.length <= 2) best = Math.max(best, 0.6);
  }
  return best;
}

export interface HelpMatch {
  entry: HelpEntry;
  score: number;
  /** Mots de la question retrouvés (racines). */
  matched: string[];
  /** Part des mots de la question retrouvés dans l'entrée (0 à 1). */
  coverage: number;
}

/** Score minimal pour qu'une entrée compte comme une réponse pertinente. */
export const HELP_MIN_SCORE = 2;
/** Au-delà, une entrée est retenue même si la question ne la recouvre qu'en partie. */
export const HELP_CONFIDENT_SCORE = 12;

/**
 * Recherche instantanée dans la FAQ : accents et casse ignorés, racines, synonymes simples,
 * pondération par champ (question > mots-clés > catégorie, réponse) et rareté des mots.
 */
export function searchHelp(query: string, opts: { limit?: number; minScore?: number; categoryId?: HelpCategoryId } = {}): HelpMatch[] {
  const limit = opts.limit ?? 8;
  const minScore = opts.minScore ?? HELP_MIN_SCORE;
  const terms = [...new Set(helpTokens(query))].slice(0, 24);
  if (terms.length === 0) return [];
  const { items, idf } = index();
  const normalizedQuery = normalizeHelpText(query);
  const weak = weakTerms();
  const termWeight = (t: string) => (weak.has(t) ? WEAK_FACTOR : 1);
  const totalWeight = terms.reduce((s, t) => s + termWeight(t), 0);
  const out: HelpMatch[] = [];
  for (const it of items) {
    if (opts.categoryId && it.entry.categoryId !== opts.categoryId) continue;
    let score = 0;
    let matchedWeight = 0;
    const matched: string[] = [];
    for (const term of terms) {
      const variants: [string, number][] = [[term, 1], ...[...(synonyms().get(term) ?? [])].map((s): [string, number] => [s, 0.55])];
      let best = 0;
      for (const [variant, factor] of variants) {
        const weight = idf(variant) * factor;
        const fieldScore = Math.max(
          matchIn(it.question, variant) * FIELD_WEIGHT.question,
          matchIn(it.keywords, variant) * FIELD_WEIGHT.keywords,
          matchIn(it.category, variant) * FIELD_WEIGHT.category,
          matchIn(it.answer, variant) * FIELD_WEIGHT.answer,
        );
        best = Math.max(best, fieldScore * weight);
      }
      if (best > 0) {
        score += best * termWeight(term);
        matchedWeight += termWeight(term);
        matched.push(term);
      }
    }
    if (score === 0) continue;
    const coverage = matchedWeight / totalWeight;
    score *= 0.4 + 0.6 * coverage;
    // Une question de la FAQ entièrement couverte par la recherche est plus probablement la bonne
    // (sur les mots de sujet : « combien de temps » ne suffit pas à désigner une question).
    const questionTerms = new Set(it.question.filter((t) => !weak.has(t)));
    const covered = [...questionTerms].filter((t) => terms.includes(t)).length;
    if (questionTerms.size > 0) score *= 1 + 0.5 * (covered / questionTerms.size);
    if (normalizedQuery.length >= 8 && it.normalizedQuestion.includes(normalizedQuery)) score += 4;
    if (score >= minScore) out.push({ entry: it.entry, score: Math.round(score * 100) / 100, matched, coverage: Math.round(coverage * 100) / 100 });
  }
  return out.sort((a, b) => b.score - a.score || a.entry.id.localeCompare(b.entry.id)).slice(0, limit);
}

export function helpEntryById(id: string): HelpEntry | undefined {
  return helpEntries().find((e) => e.id === id);
}

export function helpCategoryById(id: string): HelpCategory | undefined {
  return HELP_CATEGORIES.find((c) => c.id === id);
}

/** Source citée sous une réponse (identifiant, question, catégorie). */
export function toHelpSource(entry: HelpEntry): { id: string; question: string; categoryId: string; categoryTitle: string } {
  return { id: entry.id, question: entry.question, categoryId: entry.categoryId, categoryTitle: helpCategoryById(entry.categoryId)?.title ?? "" };
}

export const HELP_NOT_FOUND_ANSWER = "Je n'ai pas trouvé de réponse à cette question dans l'aide de Selio. Essayez avec d'autres mots (par exemple « essai gratuit », « extension », « marge » ou « supprimer mes données ») ou parcourez les catégories de la FAQ.";

export interface HelpFaqAnswer {
  found: boolean;
  /** Réponse de la FAQ la plus pertinente, telle quelle. */
  answer: string;
  /** Questions retenues, de la plus pertinente à la moins pertinente (3 au plus). */
  sources: HelpEntry[];
  matches: HelpMatch[];
}

/**
 * Réponse tirée de la FAQ : la réponse de l'entrée la plus pertinente, et jusqu'à trois
 * questions sources (celles dont le score reste proche du meilleur).
 */
export function answerFromHelp(question: string, opts: { maxSources?: number } = {}): HelpFaqAnswer {
  const matches = searchHelp(question, { limit: 6 });
  const top = matches[0];
  // Une correspondance trop partielle (moins de la moitié des mots, score faible) n'est pas une réponse.
  if (!top || (top.coverage < 0.5 && top.score < HELP_CONFIDENT_SCORE)) return { found: false, answer: HELP_NOT_FOUND_ANSWER, sources: [], matches };
  const sources = matches.filter((m) => m.score >= top.score * 0.5).slice(0, opts.maxSources ?? 3).map((m) => m.entry);
  return { found: true, answer: top.entry.answer, sources, matches };
}

// ---------------------------------------------------------------------------
// Centre d'aide par thèmes (page « Aide écrite ») : une vue de plus sur les mêmes questions
// ---------------------------------------------------------------------------

export type HelpThemeId = "demarrer" | "installation" | "fonctionnalites" | "ventes-compta" | "assistant-ia" | "depannage" | "abonnement-compte";

export interface HelpTheme {
  id: HelpThemeId;
  title: string;
  summary: string;
  /** Animation en motion design liée au thème (« /motion/<id>.mp4 »), quand il y en a une. */
  animation?: string;
}

export const HELP_THEMES: readonly HelpTheme[] = [
  { id: "demarrer", title: "Démarrer", summary: "Ce qu'est Selio, par où commencer et comment s'y retrouver.", animation: "/motion/selio-en-30-secondes.mp4" },
  { id: "installation", title: "Installation", summary: "Relier Vinted, installer l'extension et l'application sur le téléphone, connecter les outils." },
  { id: "fonctionnalites", title: "Fonctionnalités", summary: "Studio, dressing et republication, Selio Bot, Track, Cloud et les automatisations.", animation: "/motion/studio.mp4" },
  { id: "ventes-compta", title: "Ventes et compta", summary: "Offres, marges, prix plancher, stock, commandes, expédition et livre des recettes.", animation: "/motion/comptabilite.mp4" },
  { id: "assistant-ia", title: "Assistant IA", summary: "L'assistant de Selio, le rôle exact de l'IA, ses réglages et vos données.", animation: "/motion/negociation-ia.mp4" },
  { id: "depannage", title: "Dépannage", summary: "Quand un compte n'est pas connecté, qu'une page n'est pas reconnue ou que l'IA ne répond pas." },
  { id: "abonnement-compte", title: "Abonnement et compte", summary: "Essai, offres, paiement, équipe, sécurité et données de votre compte." },
];

const THEME_BY_ENTRY: Record<string, HelpThemeId> = {
  "tuto-importer-stock": "demarrer", "filiales-selio": "demarrer", "global-pays": "demarrer",
  "tuto-tout-connecter": "installation", "tuto-relier-vinted": "installation", "tuto-installer-telephone": "installation", "tuto-bot-navigateur": "installation",
  "tuto-mettre-a-jour-extension": "installation", "cloud-comment-ca-marche": "installation", "connecteur-ia-mcp": "installation", mobile: "installation",
  "assistant-aide": "assistant-ia", "assistant-actions": "assistant-ia", "role-ia": "assistant-ia", "modele-ia": "assistant-ia", "limite-ia": "assistant-ia",
  "reglages-ia": "assistant-ia", "ia-confidentialite": "assistant-ia", "tuto-negociation-ia": "assistant-ia", "prix-conseille": "assistant-ia",
  "statut-compte-extension": "depannage", "ia-indisponible": "depannage", "tuto-verifier-page-vinted": "depannage", "rythme-ajuste": "depannage", "parler-conseiller": "depannage",
  "regles-marge": "ventes-compta", "analyse-boutique": "ventes-compta", "apres-vente": "ventes-compta", "cout-reel-achat": "ventes-compta",
  "tuto-code-promo-abonnement": "abonnement-compte", "tuto-inviter-agent": "abonnement-compte", "generateur-compte": "abonnement-compte", "agence-marque-blanche": "abonnement-compte", "beta-selio": "abonnement-compte",
};

const THEME_BY_CATEGORY: Record<HelpCategoryId, HelpThemeId> = {
  demarrer: "demarrer", tutoriels: "fonctionnalites", comptes: "installation", generateur: "fonctionnalites", dressing: "fonctionnalites", achats: "fonctionnalites",
  messagerie: "ventes-compta", automatisation: "fonctionnalites", gestion: "ventes-compta", equipe: "abonnement-compte", tarifs: "abonnement-compte", donnees: "abonnement-compte", filiales: "fonctionnalites",
};

/** Thème d'une question (centre d'aide) : d'abord la question elle-même, sinon sa catégorie. */
export function helpThemeOf(entry: Pick<HelpEntry, "id" | "categoryId">): HelpThemeId {
  return THEME_BY_ENTRY[entry.id] ?? THEME_BY_CATEGORY[entry.categoryId];
}

/** Temps de lecture estimé d'une réponse : 200 mots par minute, 1 minute au moins. */
export function helpReadingMinutes(entry: Pick<HelpEntry, "question" | "answer">): number {
  const words = `${entry.question} ${entry.answer}`.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
  return Math.max(1, Math.ceil(words / 200));
}

/**
 * Questions liées (même thème) : d'abord celles qui partagent le plus de mots-clés, puis les plus proches dans
 * l'ordre de l'aide. Jamais la question elle-même ni la vue d'ensemble.
 */
export function relatedHelpEntries(entry: HelpEntry, limit = 3): HelpEntry[] {
  const all = helpEntries();
  const theme = helpThemeOf(entry);
  const at = all.indexOf(entry);
  const mine = new Set(entry.keywords.map((k) => normalizeHelpText(k)));
  return all
    .map((e, i) => ({ e, i, shared: e.keywords.filter((k) => mine.has(normalizeHelpText(k))).length }))
    .filter(({ e }) => e.id !== entry.id && e.id !== HELP_OVERVIEW_ID && helpThemeOf(e) === theme)
    .sort((a, b) => b.shared - a.shared || Math.abs(a.i - at) - Math.abs(b.i - at))
    .slice(0, limit)
    .map(({ e }) => e);
}
