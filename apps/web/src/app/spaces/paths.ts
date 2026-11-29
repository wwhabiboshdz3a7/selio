/** Accueil central des espaces (Selio Hub) : page d'arrivée après connexion. */
export const HUB_PATH = "/app/espaces";

/**
 * Adresse de base de chaque filiale (hors Selio Manager, qui occupe /app). Les pages historiques du radar
 * (bonnes affaires, achats à valider, achat automatique) gardent leurs adresses /app/… pour que les liens
 * existants (alertes sur le téléphone, journal, favoris) restent valides, mais appartiennent à Selio Bot.
 * Selio Cloud (/cloud) et Selio Agent (/agents) ne sont pas des filiales : intégrés à Selio Manager, ils
 * n'ont pas d'entrée ici et prennent donc le menu du Manager.
 */
export const SPACE_PREFIXES = [
  ["/app/radar", "bot"], ["/app/purchase", "bot"], ["/app/auto-buy", "bot"],
  ["/studio", "studio"], ["/track", "track"], ["/bot", "bot"], ["/comptes", "generateur"],
] as const;

/** Fonctionnalités intégrées à Selio Manager, avec leurs propres pages (sous-menu dans le menu du Manager). */
export const FEATURE_PREFIXES = [["/cloud", "cloud"], ["/agents", "agents"]] as const;

/**
 * Filiale seule : /filiale/<nom>[/<page>] ouvre une filiale dans un écran à elle (nouvel onglet ou fenêtre),
 * sans le menu du hub, puis mène à son adresse habituelle (/filiale/track/filtres → /track/filtres). Le nom
 * public de chaque filiale dans l'adresse (« manager », « compte ») remplace les identifiants historiques.
 */
export const STANDALONE_PREFIX = "/filiale";
export const FILIALE_SLUGS = { selio: "manager", studio: "studio", track: "track", bot: "bot", generateur: "compte" } as const;

/**
 * Adresses internes autorisées après connexion (jamais de redirection externe ; /generateur redirige vers /comptes,
 * /manager vers /app, /filiale/… vers l'adresse de la filiale, en écran seul).
 */
export const APP_PATH_PATTERN = /^\/(app|studio|track|bot|cloud|agents|comptes|generateur|manager|filiale)(\/[a-z0-9-]+)*$/;
