import type { KeywordSituation } from "@selio/contracts";
import { parseCsv } from "./csv";

/**
 * Réponses types (retour d'Ibrahim) : Selio répond avec une vraie IA, mais le vendeur veut voir et modifier les
 * réponses aux questions banales. Chaque réponse type est une situation par mots-clés au gabarit (variables
 * {prenom}, {article}, {prix}) : rangée dans Automatisation › Réponse automatique, modifiable, jamais une décision
 * de prix (les offres suivent la négociation automatique).
 */
const t = (id: string, name: string, keywords: string[], template: string): KeywordSituation => ({
  id: `type-${id}`, name, keywords, matchMode: "any", response: { kind: "template", template }, decisionOverride: null, enabled: true,
});

export const REPLY_TEMPLATE_LIBRARY: readonly KeywordSituation[] = [
  t("dispo", "Toujours disponible ?", ["dispo", "disponible", "toujours là", "encore là", "toujours dispo"], "Bonjour {prenom} ! Oui, « {article} » est toujours disponible. Vous pouvez l'acheter directement, je l'envoie rapidement."),
  t("reserve", "Réservation", ["réserver", "reserver", "réservation", "mettre de côté", "garder pour moi"], "Bonjour {prenom}, je ne peux pas réserver les articles, mais vous pouvez l'acheter dès maintenant : il part sous 24 à 48 h."),
  t("mesures", "Mesures", ["mesure", "mesures", "dimensions", "longueur", "largeur", "tour de taille", "aisselles"], "Bonjour {prenom}, les mesures sont dans la description de l'annonce. S'il vous en manque une, dites-moi laquelle et je la prends pour vous."),
  t("taille", "Taille et coupe", ["taille comment", "taille grand", "taille petit", "coupe", "il taille", "elle taille"], "Bonjour {prenom}, « {article} » taille normalement. Les mesures sont dans la description pour comparer avec un vêtement que vous avez déjà."),
  t("etat", "État et défauts", ["état", "etat", "usé", "bouloché"], "Bonjour {prenom}, l'état est décrit dans l'annonce et les photos montrent l'article tel quel. Je peux vous envoyer une photo en plus si vous voulez."),
  t("photo", "Photo en plus", ["une photo", "autre photo", "photo de l'étiquette", "porté sur vous", "de dos"], "Bonjour {prenom}, bien sûr, je vous envoie une photo en plus dans la journée."),
  t("lot", "Lots", ["lot", "plusieurs articles", "groupé"], "Bonjour {prenom}, oui je fais des lots ! Ajoutez les articles qui vous plaisent au même lot et faites-moi une offre groupée."),
  t("envoi", "Envoi et délai", ["envoi", "expédition", "expedition", "livraison", "vous envoyez"], "Bonjour {prenom}, j'expédie sous 24 à 48 h après l'achat, avec un suivi. Je vous préviens dès que c'est parti."),
  t("main-propre", "Remise en main propre", ["main propre", "en main propre", "récupérer", "recuperer", "se voir"], "Bonjour {prenom}, je passe uniquement par l'envoi Vinted : c'est plus sûr pour nous deux, avec la protection acheteurs."),
  t("authentique", "Authenticité", ["authentique", "original", "contrefaçon", "fake"], "Bonjour {prenom}, oui, « {article} » est authentique. Je peux vous envoyer une photo de l'étiquette si vous voulez."),
  t("echange", "Échange", ["échange", "echange", "troc", "troquer"], "Bonjour {prenom}, je ne fais pas d'échange, mais « {article} » reste disponible à la vente."),
  t("lavage", "Lavage et odeur", ["lavé", "odeur", "fumeur", "animaux"], "Bonjour {prenom}, l'article est propre, rangé dans un intérieur non fumeur."),
  t("matiere", "Matière", ["matière", "matiere", "composition", "laine", "coton", "tissu"], "Bonjour {prenom}, la composition est indiquée dans l'annonce et sur l'étiquette. Je peux vous envoyer une photo de l'étiquette."),
  t("couleur", "Couleur réelle", ["couleur", "teinte", "plus foncé", "plus clair"], "Bonjour {prenom}, les photos sont prises à la lumière du jour : la couleur est fidèle à la réalité."),
  t("suivi", "Où est mon colis ?", ["numéro de suivi", "pas reçu", "pas recu", "où est mon colis"], "Bonjour {prenom}, votre colis est parti : le suivi est dans votre commande Vinted. Je regarde de mon côté s'il y a un souci."),
  t("retard", "Retard d'envoi", ["toujours pas envoyé", "pas encore envoyé", "retard", "attendre"], "Bonjour {prenom}, désolé pour l'attente ! Le colis part au plus tard demain, je vous préviens dès qu'il est déposé."),
  t("negociable", "Le prix est-il négociable ?", ["négociable", "negociable", "dernier prix", "meilleur prix"], "Bonjour {prenom}, vous pouvez me faire une offre directement avec le bouton « Faire une offre » : je regarde chaque proposition."),
];

/** Champs reconnus dans un export de réponses (Bleam, tableur, autre outil). */
const NAME_COLS = ["titre", "title", "name", "nom", "label", "libelle", "intitule", "question", "raccourci", "shortcut"];
const TEXT_COLS = ["message", "content", "contenu", "texte", "text", "reponse", "response", "body", "corps", "template", "modele"];
const KEY_COLS = ["mots_cles", "mot_cle", "keywords", "keyword", "tags", "declencheurs", "triggers"];

const key = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim().replace(/[\s-]+/g, "_");
const clip = (s: unknown, n: number) => (typeof s === "string" ? [...s].filter((c) => c === "\n" || c === "\t" || c.charCodeAt(0) >= 32).join("").trim().slice(0, n) : "");
const STOP = new Set(["le", "la", "les", "un", "une", "des", "de", "du", "et", "ou", "pour", "avec", "sans", "sur", "vous", "votre", "mon", "ma", "mes"]);

/** Mots-clés tirés du titre quand l'export n'en donne pas : les mots de 3 lettres ou plus. */
function keywordsFrom(name: string): string[] {
  const words = name.toLowerCase().split(/[^a-zà-ÿ0-9']+/i).filter((w) => w.length >= 3 && !STOP.has(w));
  return [...new Set(words)].slice(0, 6);
}

/**
 * Variables d'un autre outil remplacées par celles de Selio : {prenom} (pseudo de l'acheteur), {article}, {prix}.
 * Formes reconnues : {{nom}}, {pseudo}, [prénom], %username%… ; le reste est gardé tel quel.
 */
export function mapTemplateVariables(text: string): string {
  return text
    .replace(/[{[%]{1,2}\s*(pr[ée]nom|pseudo|username|user|buyer|acheteur|nom|name|login)\s*[}\]%]{1,2}/gi, "{prenom}")
    .replace(/[{[%]{1,2}\s*(article|item|produit|titre|title|annonce)\s*[}\]%]{1,2}/gi, "{article}")
    .replace(/[{[%]{1,2}\s*(prix|price|montant)\s*[}\]%]{1,2}/gi, "{prix}");
}

export interface ImportedReplies { replies: KeywordSituation[]; warnings: string[] }

/**
 * Lit un export de réponses enregistrées (Bleam ou autre outil) et le range en réponses types de Selio :
 * JSON (liste d'objets, ou objet avec une liste), CSV (colonnes titre / message / mots-clés), ou texte simple
 * (un bloc par réponse : première ligne = titre, lignes suivantes = message, blocs séparés par une ligne vide).
 * Le format exact de Bleam n'a pas été vérifié sur un vrai fichier : la lecture est volontairement tolérante.
 * Jamais plus de 50 réponses ; une réponse sans texte est ignorée.
 */
export function parseRepliesExport(content: string, idPrefix = "import"): ImportedReplies {
  const text = content.replace(/^﻿/, "").trim();
  const warnings: string[] = [];
  const rows: { name: string; message: string; keywords: string[] }[] = [];
  const fromRecord = (r: Record<string, unknown>) => {
    const k = new Map(Object.entries(r).map(([a, v]) => [key(a), v]));
    const pick = (cols: string[]) => cols.map((c) => k.get(c)).find((v) => typeof v === "string" && v.trim()) as string | undefined;
    const kws = KEY_COLS.map((c) => k.get(c)).find((v) => v !== undefined);
    const keywords = Array.isArray(kws) ? kws.map((x) => clip(x, 60)) : typeof kws === "string" ? kws.split(/[,;|]/).map((x) => clip(x, 60)) : [];
    rows.push({ name: clip(pick(NAME_COLS) ?? "", 80), message: clip(pick(TEXT_COLS) ?? "", 600), keywords: keywords.filter((x) => x.length >= 2) });
  };
  if (!text) return { replies: [], warnings: ["Fichier vide."] };
  if (text.startsWith("{") || text.startsWith("[")) {
    let data: unknown;
    try { data = JSON.parse(text); } catch { return { replies: [], warnings: ["JSON illisible."] }; }
    let list: unknown = data;
    if (data && typeof data === "object" && !Array.isArray(data)) list = Object.values(data as Record<string, unknown>).find(Array.isArray) ?? [data];
    for (const r of (Array.isArray(list) ? list : []).slice(0, 500)) if (r && typeof r === "object" && !Array.isArray(r)) fromRecord(r as Record<string, unknown>);
  } else {
    const table = parseCsv(text.slice(0, 1_000_000));
    const header = (table[0] ?? []).map(key);
    if (header.some((h) => TEXT_COLS.includes(h))) {
      for (const line of table.slice(1, 501)) fromRecord(Object.fromEntries(header.map((h, j) => [h, line[j] ?? ""])));
    } else {
      for (const block of text.split(/\r?\n\s*\r?\n/).slice(0, 500)) {
        const lines = block.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
        if (lines.length === 0) continue;
        const [first, ...rest] = lines;
        rows.push(rest.length ? { name: clip(first!.replace(/[:：]\s*$/, ""), 80), message: clip(rest.join("\n"), 600), keywords: [] } : { name: clip(first!.slice(0, 40), 80), message: clip(first!, 600), keywords: [] });
      }
    }
  }
  const replies: KeywordSituation[] = [];
  let skipped = 0;
  for (const [i, r] of rows.entries()) {
    if (!r.message) { skipped++; continue; }
    const name = r.name || `Réponse ${i + 1}`;
    const keywords = (r.keywords.length ? r.keywords : keywordsFrom(name)).slice(0, 20);
    if (keywords.length === 0) { skipped++; continue; }
    if (replies.length >= 50) { warnings.push("50 réponses au plus : les suivantes sont ignorées."); break; }
    replies.push({ id: `${idPrefix}-${i + 1}`, name, keywords, matchMode: "any", response: { kind: "template", template: mapTemplateVariables(r.message) }, decisionOverride: null, enabled: true });
  }
  if (skipped) warnings.push(`${skipped} réponse(s) ignorée(s) : sans texte ou sans mot-clé reconnaissable.`);
  if (rows.length === 0) warnings.push("Aucune réponse reconnue (colonnes titre et message attendues).");
  return { replies, warnings };
}
