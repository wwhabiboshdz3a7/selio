/**
 * Boutons « info » (feuille de route bêta, P3) : à côté du titre de chaque page, un « i » qui dit en deux phrases à
 * quoi sert la fonction, et renvoie à la réponse de l'aide qui va plus loin. Une seule source pour toutes les pages :
 * l'application trouve l'explication à partir de l'adresse (`pageInfoFor`). Les identifiants d'aide sont vérifiés par
 * les tests (une réponse qui disparaît casse le test, jamais un lien mort).
 */
export interface PageInfo {
  /** Adresse de la page ; « :x » remplace un identifiant (article, conversation…). */
  path: string;
  /** Ce que fait la fonction, en mots simples (deux phrases au plus). */
  text: string;
  /** Réponse de l'aide qui va plus loin (identifiant de `helpEntries()`). */
  helpId?: string;
}

export const PAGE_INFOS: readonly PageInfo[] = [
  { path: "/app", text: "Votre tableau de bord : ventes, marge, messages à traiter et ce que Selio a fait pour vous, d'un coup d'œil.", helpId: "premiers-pas" },
  { path: "/app/onboarding", text: "Le démarrage, étape par étape : relier Vinted, importer votre stock et choisir vos automatisations.", helpId: "tuto-tout-connecter" },
  { path: "/app/dressing", text: "Chaque annonce en ligne reçoit une note sur 100 (vues, favoris, qualité, prix face au marché), avec ce qu'il faut améliorer et ce qu'il faut republier.", helpId: "note-annonce" },
  { path: "/app/gestion-stock", text: "La gestion de stock intelligente republie vos annonces au bon moment, catégorie par catégorie. Le prix de la republication est décidé par l'IA, ou garde le même prix si vous le désactivez.", helpId: "gestion-stock-regles" },
  { path: "/app/gestion-stock/journal", text: "Tout ce que la gestion de stock a fait ou prévu, article par article, avec la raison en clair.", helpId: "gestion-stock-regles" },
  { path: "/app/items", text: "Tous vos articles : en ligne, en stock, vendus. Prix d'achat, prix plancher et marge réelle de chacun.", helpId: "statuts-articles" },
  { path: "/app/items/new", text: "Créer un article à la main : photos, titre, prix d'achat et prix plancher (le prix sous lequel Selio ne descend jamais).", helpId: "prix-plancher" },
  { path: "/app/items/import", text: "Importer votre stock d'un coup, depuis un ou plusieurs fichiers CSV.", helpId: "tuto-importer-stock" },
  { path: "/app/items/lots", text: "Les lots que Selio vous propose : plusieurs articles pour un même acheteur, une seule livraison, une remise décidée par l'IA.", helpId: "messages-favoris" },
  { path: "/app/items/:x", text: "La fiche de l'article : prix, marge, photos, annonces en ligne et historique.", helpId: "calcul-marge" },
  { path: "/app/automatisation", text: "Toutes vos automatisations au même endroit : ce qui est activé, ce qui attend, et où le régler.", helpId: "automatisations" },
  { path: "/app/automatisation/negociation", text: "Selio répond aux offres à votre place : l'IA décide la remise de chaque article, jamais sous votre prix plancher ni votre marge minimale.", helpId: "tuto-negociation-ia" },
  { path: "/app/automatisation/favoris", text: "Un message aux personnes qui ont mis votre article en favori, avec une offre si vous le souhaitez.", helpId: "messages-favoris" },
  { path: "/app/automatisation/reponse", text: "« Il taille comment ? », « Toujours dispo ? » : Selio répond aux acheteurs à votre place, dans votre style, avec vos réponses types.", helpId: "envoi-messages" },
  { path: "/app/automatisation/apres-vente", text: "Après une vente, l'acheteur reçoit votre message de remerciement. Bordereaux et suivi du colis arrivent ensuite.", helpId: "apres-vente" },
  { path: "/app/automatisation/stock", text: "Quand un article que vous avez coché se vend, Selio crée le même article et le remet en vente sur le même compte Vinted.", helpId: "stock-automatique" },
  { path: "/app/automatisation/relances", text: "Une relance polie quand un acheteur ne répond plus, au bon moment.", helpId: "tuto-relances-republication" },
  { path: "/app/automatisation/republication", text: "La republication remet vos annonces en tête des nouveautés de Vinted, avec un nouveau titre et une nouvelle photo de couverture.", helpId: "comment-republier" },
  { path: "/app/messages", text: "Toutes vos conversations Vinted. Pour chacune, vous choisissez : le bot répond, ou vous répondez vous-même.", helpId: "envoi-messages" },
  { path: "/app/messages/:x", text: "La conversation, avec l'article, l'offre en cours et ce que Selio propose de répondre.", helpId: "decision-offre" },
  { path: "/app/customers", text: "Vos acheteurs, classés par chiffre d'affaires, avec une idée de récompense pour les fidèles.", helpId: "fiches-clients" },
  { path: "/app/orders", text: "Vos ventes, leur expédition et les retours. Chaque retour vous est signalé par une notification.", helpId: "commande-automatique" },
  { path: "/app/analytics", text: "Vos chiffres : ventes, marge, délai de vente, et ce qui marche le mieux.", helpId: "calcul-analyses" },
  { path: "/app/comptabilite", text: "Votre livre des recettes et votre registre des achats, tenus tout seuls, avec le chiffre d'affaires encaissé à déclarer chaque mois ou trimestre.", helpId: "livre-des-recettes" },
  { path: "/app/radar", text: "Selio Bot cherche les bonnes affaires selon vos recherches, et note chacune sur 100.", helpId: "note-affaire" },
  { path: "/app/auto-buy", text: "L'achat automatique, dans vos limites de dépenses. Désactivé par défaut.", helpId: "achat-auto" },
  { path: "/app/accounts", text: "Vos comptes Vinted (et autres plateformes) : état de la connexion, rôle (vente, achat, perso) et santé du compte.", helpId: "plusieurs-comptes" },
  { path: "/app/stock-sync", text: "Un article vendu sur une plateforme doit être retiré des autres. Selio vous donne ici le lien de chaque annonce à retirer.", helpId: "multi-plateforme" },
  { path: "/app/nouveautes", text: "Ce qui change dans Selio, et comment s'en servir en quelques étapes.", helpId: "nouveautes" },
  { path: "/app/settings/ai", text: "Le ton et la signature de vos messages écrits par l'IA, et son état.", helpId: "reglages-ia" },
  { path: "/app/settings/members", text: "Les personnes qui ont accès à votre espace, et leur rôle.", helpId: "roles-equipe" },
  { path: "/app/settings/access", text: "Les personnes qui ont accès à votre espace, et ce que chaque rôle permet.", helpId: "roles-equipe" },
  { path: "/app/settings/billing", text: "Votre offre, votre essai et votre paiement.", helpId: "paiement" },
  { path: "/app/settings/data", text: "Exporter vos données ou supprimer votre compte.", helpId: "export-donnees" },
  { path: "/app/settings/security", text: "Mot de passe, sessions ouvertes et protection de votre compte.", helpId: "securite-compte" },
  { path: "/app/settings/migration", text: "Reprendre vos données d'un autre outil (Bleam, V-Tools…) : fichiers ou dossier entier.", helpId: "migration-vtools" },
  { path: "/studio", text: "Selio Studio prépare vos annonces à partir de vos photos : titre, description, prix conseillé et ordre des photos.", helpId: "tuto-annonce-studio" },
  { path: "/studio/depot", text: "Prenez les photos au téléphone, préparez l'annonce sur l'ordinateur.", helpId: "tuto-depot-photos" },
  { path: "/studio/regles", text: "Pour chaque type d'article, la photo de couverture et son style. Selio range les photos de l'annonce dans cet ordre.", helpId: "tuto-annonce-studio" },
  { path: "/track", text: "Selio Track lit le marché : prix qui se vendent, niches qui montent, vendeurs concurrents.", helpId: "track-en-clair" },
  { path: "/track/filtres", text: "Un filtre suivi est relu toutes les 2 heures : prix médian jour par jour, annonces nouvelles et disparues.", helpId: "tuto-filtre-track" },
  { path: "/track/niches", text: "Une note sur 100 pour une marque dans une catégorie : est-ce que ça se vend, vite et bien ? Au-dessus de 70, foncez.", helpId: "track-en-clair" },
  { path: "/track/photo", text: "Une photo de l'article : Selio lit la marque, la catégorie et l'état, puis estime son prix de revente.", helpId: "track-en-clair" },
  { path: "/track/ventes", text: "Ce qui se vend, par marque et catégorie : volumes et prix médians, sans aucun vendeur ni annonce.", helpId: "track-en-clair" },
  { path: "/track/vendeurs", text: "Bientôt disponible : comparer votre boutique à celle d'autres vendeurs.", helpId: "track-en-clair" },
  { path: "/bot", text: "Selio Bot cherche, surveille et note les bonnes affaires, avec vos limites de dépenses.", helpId: "selio-bot" },
  { path: "/bot/recherches", text: "Vos recherches : mots-clés, tailles, marques et prix maximum. Le bot les relit pour vous.", helpId: "bien-ecrire-mots-cles" },
  { path: "/cloud", text: "Selio Cloud fait tourner vos automatisations même quand votre ordinateur est éteint.", helpId: "selio-cloud" },
  { path: "/cloud/comptes", text: "Les comptes Vinted que Selio Cloud utilise, et leur rythme.", helpId: "cloud-comment-ca-marche" },
  { path: "/cloud/journal", text: "Tout ce que Selio Cloud a fait, action par action.", helpId: "rythme-ajuste" },
];

function matches(pattern: string, path: string): boolean {
  const a = pattern.split("/").filter(Boolean);
  const b = path.split("/").filter(Boolean);
  return a.length === b.length && a.every((seg, i) => seg.startsWith(":") || seg === b[i]);
}

/** L'explication de la page à cette adresse (sans « ? » ni « # »), ou null si la page n'en a pas. */
export function pageInfoFor(pathname: string): PageInfo | null {
  const clean = pathname.split(/[?#]/)[0]!.replace(/\/+$/, "") || "/";
  return PAGE_INFOS.find((p) => p.path === clean) ?? PAGE_INFOS.find((p) => p.path.includes(":") && matches(p.path, clean)) ?? null;
}
