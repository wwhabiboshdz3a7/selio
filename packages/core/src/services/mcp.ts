import { z } from "zod";
import { ITEM_CATEGORIES, ITEM_STATUSES, STOCK_ARTICLE_TYPES, stockRuleLabel, type StockTypeRule } from "@selio/contracts";
import { AppError, redactForRole, type OrgContext } from "../context";
import * as analytics from "./analytics";
import * as items from "./items";
import * as stockAutopilot from "./stock-autopilot";
import * as track from "./track";

/**
 * Connecteur MCP de Selio (Model Context Protocol, transport HTTP « streamable », sans état) : Claude, Cursor ou tout
 * client MCP parle à Selio avec un jeton personnel (Paramètres › Connecteur IA).
 *
 * Règles :
 * - il touche aux données DE SELIO (stock, ventes, règles, Track), jamais à Vinted directement : publier, republier,
 *   écrire ou acheter sur Vinted reste le travail de l'extension et de Selio Cloud, avec leurs garde-fous ;
 * - droits du rôle de la personne (mêmes `requireAction` que l'API) et montants masqués sans « finances.read »
 *   (`redactForRole`, appliqué ici car la réponse est du texte) ;
 * - les outils qui modifient quelque chose sont marqués (`readOnlyHint: false`) : le client demande confirmation ;
 *   aucun ne publie, ne supprime ni n'achète.
 */

export const MCP_PROTOCOL_VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"] as const;
export const MCP_SERVER_INFO = { name: "selio", title: "Selio", version: "1.0.0" };

type JsonSchema = Record<string, unknown>;
interface McpTool {
  name: string;
  title: string;
  description: string;
  inputSchema: JsonSchema;
  readOnly: boolean;
  run: (ctx: OrgContext, args: Record<string, unknown>) => Promise<unknown>;
}

const euros = (cents: number | null | undefined) => (cents === null || cents === undefined ? null : `${(cents / 100).toFixed(2).replace(".", ",")} €`);

const listArgs = z.object({
  statut: z.enum(ITEM_STATUSES).optional(),
  recherche: z.string().trim().max(120).optional(),
  categorie: z.enum(ITEM_CATEGORIES).optional(),
  marque: z.string().trim().max(80).optional(),
  limite: z.number().int().min(1).max(50).default(20),
});
const periodArgs = z.object({ periode: z.enum(["7d", "30d", "90d", "12m"]).default("30d") });
const ruleArgs = z.object({
  type: z.enum(STOCK_ARTICLE_TYPES),
  public: z.enum(["homme", "femme", "tous"]).default("tous"),
  republier_apres_jours: z.number().int().min(1).max(90),
  baisse_apres_jours: z.number().int().min(1).max(180).optional(),
  baisse_pourcentage: z.number().min(1).max(30).optional(),
});
const draftArgs = z.object({
  titre: z.string().trim().min(3).max(200),
  description: z.string().trim().max(5000).default(""),
  marque: z.string().trim().max(80).optional(),
  taille: z.string().trim().max(40).optional(),
  categorie: z.enum(ITEM_CATEGORIES).optional(),
  prix_euros: z.number().min(1).max(100_000).optional(),
});

function parse<T>(schema: z.ZodType<T>, args: Record<string, unknown>): T {
  const r = schema.safeParse(args ?? {});
  if (!r.success) throw new AppError("validation", `Paramètres invalides : ${r.error.issues.map((i) => `${i.path.join(".") || "?"} ${i.message}`).join(" ; ")}`, 400);
  return r.data;
}

const itemLine = (i: { id: string; title: string; status: string; brand: string | null; size: string | null; category: string; listedPriceCents: number | null; purchasePriceCents?: number | null; listedAt: string | null; soldAt: string | null }) => ({
  id: i.id, titre: i.title, statut: i.status, marque: i.brand, taille: i.size, categorie: i.category,
  prix_affiche: euros(i.listedPriceCents), prix_achat: i.purchasePriceCents === undefined ? undefined : euros(i.purchasePriceCents),
  en_ligne_depuis: i.listedAt, vendu_le: i.soldAt,
});

export const MCP_TOOLS: readonly McpTool[] = [
  {
    name: "resume_boutique",
    title: "Résumé de la boutique",
    description: "Ventes, chiffre d'affaires (si votre rôle voit les montants), délai moyen de vente et ce qui se vend le mieux, sur une période.",
    inputSchema: { type: "object", properties: { periode: { type: "string", enum: ["7d", "30d", "90d", "12m"], description: "Période (30d par défaut)." } } },
    readOnly: true,
    async run(ctx, args) {
      const { periode } = parse(periodArgs, args);
      const d = redactForRole(ctx.role, await analytics.getAnalytics(ctx, { period: periode }));
      return {
        periode, ventes: d.sales.orderCount, chiffre_affaires: euros(d.sales.revenueCents), marge: euros(d.sales.marginCents),
        ventes_periode_precedente: d.previousSales.orderCount, jours_moyens_pour_vendre: d.stock.averageDaysToSell,
        taux_ecoulement: d.stock.sellThroughRate, categories: d.byCategory.slice(0, 5).map((c) => ({ categorie: c.key, ventes: c.orderCount })),
        marques: d.byBrand.slice(0, 5).map((b) => ({ marque: b.key, ventes: b.orderCount })),
      };
    },
  },
  {
    name: "lister_articles",
    title: "Lister les articles",
    description: "Articles du stock, filtrables par statut (in_stock, listed, reserved, sold, archived), recherche, catégorie et marque.",
    inputSchema: { type: "object", properties: {
      statut: { type: "string", enum: [...ITEM_STATUSES] }, recherche: { type: "string" }, categorie: { type: "string", enum: [...ITEM_CATEGORIES] },
      marque: { type: "string" }, limite: { type: "integer", minimum: 1, maximum: 50 },
    } },
    readOnly: true,
    async run(ctx, args) {
      const a = parse(listArgs, args);
      const page = redactForRole(ctx.role, await items.listItems(ctx, { status: a.statut, q: a.recherche, category: a.categorie, brand: a.marque, pageSize: a.limite }));
      return { total: page.total, articles: page.items.map(itemLine) };
    },
  },
  {
    name: "voir_article",
    title: "Voir un article",
    description: "Le détail d'un article (titre, description, prix, statut, nombre de photos) à partir de son identifiant.",
    inputSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] },
    readOnly: true,
    async run(ctx, args) {
      const id = parse(z.object({ id: z.string().min(1).max(64) }), args).id;
      const i = redactForRole(ctx.role, await items.getItem(ctx, id));
      return { ...itemLine(i), description: i.description, plancher: euros(i.floorPriceCents), photos: i.photos.length, etiquettes: i.tags };
    },
  },
  {
    name: "regles_stock",
    title: "Règles de la gestion de stock",
    description: "La gestion de stock intelligente : activée ou non, règles de republication par catégorie (homme et femme séparés), annonces à republier.",
    inputSchema: { type: "object", properties: {} },
    readOnly: true,
    async run(ctx) {
      const o = await stockAutopilot.getOverview(ctx);
      return {
        activee: o.settings.enabled, republier_apres_jours_par_defaut: o.republishAfterDays,
        categories: o.types.map((t) => ({ categorie: t.label, en_ligne: t.listed, a_republier: t.due, republier_apres_jours: t.republishAfterDays, regle_propre: t.custom })),
      };
    },
  },
  {
    name: "ajouter_regle_stock",
    title: "Ajouter une règle de stock",
    description: "Crée ou remplace la règle d'une catégorie : republier après N jours, et en option une baisse de prix. Ne publie rien sur Vinted.",
    inputSchema: { type: "object", properties: {
      type: { type: "string", enum: [...STOCK_ARTICLE_TYPES], description: "Type d'article (jean, doudoune, pull…)." },
      public: { type: "string", enum: ["homme", "femme", "tous"] },
      republier_apres_jours: { type: "integer", minimum: 1, maximum: 90 },
      baisse_apres_jours: { type: "integer", minimum: 1, maximum: 180 },
      baisse_pourcentage: { type: "number", minimum: 1, maximum: 30 },
    }, required: ["type", "republier_apres_jours"] },
    readOnly: false,
    async run(ctx, args) {
      const a = parse(ruleArgs, args);
      const audience = a.public === "homme" ? "men" : a.public === "femme" ? "women" : null;
      const o = await stockAutopilot.getOverview(ctx);
      const rule: StockTypeRule = {
        type: a.type, audience, republishAfterDays: a.republier_apres_jours,
        dropAfterDays: a.baisse_apres_jours ?? null, dropRate: a.baisse_pourcentage ? a.baisse_pourcentage / 100 : null, raise: null,
      };
      const byType = [...o.settings.byType.filter((r) => !(r.type === a.type && r.audience === audience)), rule];
      await stockAutopilot.updateSettings(ctx, { settings: { ...o.settings, byType } });
      return { ok: true, regle: stockRuleLabel(a.type, audience), republier_apres_jours: a.republier_apres_jours, baisse: a.baisse_pourcentage ? `${a.baisse_pourcentage} % après ${a.baisse_apres_jours ?? "le délai général de"} jours` : null };
    },
  },
  {
    name: "filtres_track",
    title: "Filtres suivis dans Track",
    description: "Les recherches Vinted suivies par Selio Track (statistiques du marché : prix médian, annonces, tendance).",
    inputSchema: { type: "object", properties: {} },
    readOnly: true,
    async run(ctx) {
      const filters = await track.listFilters(ctx);
      return { filtres: filters.map((f) => ({ id: f.id, nom: f.name, actif: f.enabled, derniere_lecture: f.lastReadAt })) };
    },
  },
  {
    name: "creer_brouillon_annonce",
    title: "Créer un brouillon d'annonce",
    description: "Ajoute un article EN STOCK (brouillon) avec son titre, sa description et son prix. Rien n'est publié sur Vinted : la publication se fait ensuite depuis Selio.",
    inputSchema: { type: "object", properties: {
      titre: { type: "string" }, description: { type: "string" }, marque: { type: "string" }, taille: { type: "string" },
      categorie: { type: "string", enum: [...ITEM_CATEGORIES] }, prix_euros: { type: "number", minimum: 1 },
    }, required: ["titre"] },
    readOnly: false,
    async run(ctx, args) {
      const a = parse(draftArgs, args);
      const item = await items.createItem(ctx, {
        title: a.titre, description: a.description, brand: a.marque ?? null, size: a.taille ?? null, ...(a.categorie ? { category: a.categorie } : {}),
        listedPriceCents: a.prix_euros ? Math.round(a.prix_euros * 100) : null, status: "in_stock", tags: ["brouillon", "connecteur-ia"],
      });
      return { ok: true, id: item.id, titre: item.title, statut: "en stock (brouillon)", a_faire: "Ajoutez des photos dans Selio, puis « Publier sur Vinted »." };
    },
  },
];

// ---------------------------------------------------------------- JSON-RPC

interface JsonRpcRequest { jsonrpc: "2.0"; id?: string | number | null; method: string; params?: Record<string, unknown> }
type JsonRpcResponse = { jsonrpc: "2.0"; id: string | number | null; result?: unknown; error?: { code: number; message: string } };

function toolList() {
  return MCP_TOOLS.map((t) => ({ name: t.name, title: t.title, description: t.description, inputSchema: t.inputSchema, annotations: { title: t.title, readOnlyHint: t.readOnly, destructiveHint: false, openWorldHint: false } }));
}

async function handleOne(ctx: OrgContext, req: JsonRpcRequest): Promise<JsonRpcResponse | null> {
  const id = req.id ?? null;
  // Notification (pas d'identifiant) : aucune réponse.
  if (req.id === undefined) return null;
  switch (req.method) {
    case "initialize": {
      const asked = typeof req.params?.protocolVersion === "string" ? req.params.protocolVersion : MCP_PROTOCOL_VERSIONS[0];
      const protocolVersion = (MCP_PROTOCOL_VERSIONS as readonly string[]).includes(asked) ? asked : MCP_PROTOCOL_VERSIONS[0];
      return { jsonrpc: "2.0", id, result: { protocolVersion, capabilities: { tools: { listChanged: false } }, serverInfo: MCP_SERVER_INFO, instructions: "Selio : gestion de stock et ventes Vinted. Les montants peuvent être masqués selon le rôle. Aucun outil ne publie ni n'achète sur Vinted." } };
    }
    case "ping":
      return { jsonrpc: "2.0", id, result: {} };
    case "tools/list":
      return { jsonrpc: "2.0", id, result: { tools: toolList() } };
    case "tools/call": {
      const name = String(req.params?.name ?? "");
      const tool = MCP_TOOLS.find((t) => t.name === name);
      if (!tool) return { jsonrpc: "2.0", id, error: { code: -32602, message: `Outil inconnu : ${name}` } };
      try {
        const out = await tool.run(ctx, (req.params?.arguments ?? {}) as Record<string, unknown>);
        return { jsonrpc: "2.0", id, result: { content: [{ type: "text", text: JSON.stringify(out, null, 2) }], structuredContent: out, isError: false } };
      } catch (e) {
        // Erreur métier (droit refusé, paramètre invalide…) : rendue au modèle comme résultat en erreur, lisible.
        const message = e instanceof AppError ? e.message : "Erreur interne de Selio.";
        if (!(e instanceof AppError)) throw e;
        return { jsonrpc: "2.0", id, result: { content: [{ type: "text", text: message }], isError: true } };
      }
    }
    default:
      return { jsonrpc: "2.0", id, error: { code: -32601, message: `Méthode non prise en charge : ${req.method}` } };
  }
}

/** Traite un message JSON-RPC (ou un lot). `null` : uniquement des notifications, rien à répondre (HTTP 202). */
export async function handleMcp(ctx: OrgContext, body: unknown): Promise<JsonRpcResponse | JsonRpcResponse[] | null> {
  const isValid = (m: unknown): m is JsonRpcRequest => typeof m === "object" && m !== null && (m as JsonRpcRequest).jsonrpc === "2.0" && typeof (m as JsonRpcRequest).method === "string";
  if (Array.isArray(body)) {
    const out = (await Promise.all(body.map((m) => (isValid(m) ? handleOne(ctx, m) : Promise.resolve<JsonRpcResponse>({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "Requête invalide" } }))))).filter((r): r is JsonRpcResponse => r !== null);
    return out.length ? out : null;
  }
  if (!isValid(body)) return { jsonrpc: "2.0", id: null, error: { code: -32600, message: "Requête invalide" } };
  return handleOne(ctx, body);
}
