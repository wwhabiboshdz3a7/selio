import { normalizeHelpText } from "@selio/domain/help";

/**
 * « Je veux faire… » → le bon menu, tout de suite (sans attendre l'IA). Chaque destination a des expressions
 * déclencheuses (comparées sans accents ni casse) ; les plus longues comptent plus.
 */
export interface AssistantIntent { label: string; path: string; phrases: string[] }

export const ASSISTANT_INTENTS: AssistantIntent[] = [
  { label: "Comptes Vinted", path: "/app/accounts", phrases: ["ajouter un compte", "relier", "compte vinted", "connecter vinted", "extension", "installer l extension", "plusieurs comptes", "nouveau compte", "comptes"] },
  { label: "Générer une annonce", path: "/studio", phrases: ["creer une annonce", "generer", "nouvelle annonce", "rediger une annonce", "studio", "mettre en vente", "photos de l article", "annonce"] },
  { label: "Dépôt de photos", path: "/studio/depot", phrases: ["depot de photos", "telephone", "envoyer les photos", "photos du telephone", "transferer les photos"] },
  { label: "Messagerie", path: "/app/messages", phrases: ["messagerie", "messages", "repondre a un acheteur", "conversation", "acheteur"] },
  { label: "Réponse automatique", path: "/app/automatisation/reponse", phrases: ["reponse automatique", "repondre automatiquement", "bot repond", "reponses automatiques"] },
  { label: "Automatisation", path: "/app/automatisation", phrases: ["automatisation", "activer le bot", "bot", "arreter les automatisations", "automatique"] },
  { label: "Négociation par IA", path: "/app/automatisation/negociation", phrases: ["negociation", "negocier", "offre", "contre offre", "accepter une offre"] },
  { label: "Relances", path: "/app/automatisation/relances", phrases: ["relance", "relancer"] },
  { label: "Messages aux favoris", path: "/app/automatisation/favoris", phrases: ["favoris", "favori", "likes"] },
  { label: "Dressing intelligent", path: "/app/dressing", phrases: ["baisser le prix", "baisse de prix", "hausse de prix", "changer le prix", "modifier le prix", "republier", "dressing"] },
  { label: "Gestion de stock intelligente", path: "/app/gestion-stock", phrases: ["gestion de stock", "republication automatique", "baisse automatique"] },
  { label: "Articles et stock", path: "/app/items", phrases: ["articles", "stock", "importer", "inventaire", "csv", "ajouter un article"] },
  { label: "Commandes et retours", path: "/app/orders", phrases: ["commandes", "commande", "vente", "bordereau", "expedition", "envoyer un colis", "retour", "retours", "rembourse"] },
  { label: "Clients", path: "/app/customers", phrases: ["clients", "client", "fiche client"] },
  { label: "Analyses", path: "/app/analytics", phrases: ["analyses", "chiffre d affaires", "marge", "statistiques", "benefice"] },
  { label: "Comptabilité", path: "/app/comptabilite", phrases: ["comptabilite", "livre des recettes", "registre des achats", "urssaf", "declarer", "declaration"] },
  { label: "Abonnement", path: "/app/settings/billing", phrases: ["abonnement", "payer", "paiement", "carte", "facture", "forfait", "offre pro", "code promo"] },
  { label: "Équipe et accès", path: "/agents", phrases: ["equipe", "inviter", "membre", "collaborateur", "employe", "acces"] },
  { label: "Paramètres", path: "/app/settings", phrases: ["parametres", "reglages", "mot de passe", "ia", "theme"] },
  { label: "Export et suppression", path: "/app/settings/data", phrases: ["exporter", "export", "supprimer mon compte", "mes donnees", "sauvegarde"] },
  { label: "Selio Bot", path: "/bot", phrases: ["bonnes affaires", "acheter", "achat", "achat automatique"] },
  { label: "Selio Track", path: "/track", phrases: ["track", "marche", "tendance", "niche", "concurrents"] },
  { label: "Selio Cloud", path: "/cloud", phrases: ["cloud", "selio cloud", "ordinateur eteint", "serveur", "tourne tout seul", "pendant que je dors"] },
  { label: "Journal des tâches", path: "/app/automations", phrases: ["journal", "historique", "file", "taches", "echec"] },
];

/** Les destinations qui correspondent le mieux à la demande (2 au plus). */
export function matchIntents(question: string, max = 2): AssistantIntent[] {
  const q = ` ${normalizeHelpText(question)} `;
  const scored = ASSISTANT_INTENTS.map((intent) => ({
    intent,
    score: intent.phrases.reduce((sum, p) => (q.includes(` ${normalizeHelpText(p)} `) ? sum + p.split(" ").length * 2 + 1 : sum), 0),
  })).filter((s) => s.score > 0);
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, max).map((s) => s.intent);
}
