import { STOCK_ARTICLE_TYPE_LABELS, type StockArticleType, type StudioPhotoRule } from "@selio/contracts";
import { articleTypeOf } from "@selio/domain";
import { repos } from "@selio/db";
import { AppError, requireAction, withOrg, type OrgContext } from "../context";

/** Types d'article étudiés au plus, couvertures lues par type, taille maximale d'une photo téléchargée. */
export const LEARN_MAX_TYPES = 8;
export const LEARN_COVERS_PER_TYPE = 3;
const MAX_IMAGE_BYTES = 3_000_000;

export interface LearnedRule extends StudioPhotoRule {
  label: string;
  /** Couvertures lues pour ce type (adresses des photos du vendeur, montrées comme exemples). */
  examples: string[];
  /** Couvertures dont la lecture a donné la règle (majorité). */
  agreeing: number;
}

export interface LearnRulesResult {
  rules: LearnedRule[];
  /** Couvertures lues par l'IA. */
  analyzed: number;
  /** Annonces sans photo lisible ou d'un type trop rare. */
  skipped: number;
}

/** Photo d'annonce Vinted (serveurs d'images de Vinted, en https) : seules celles-ci sont téléchargées. */
export function isVintedImage(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === "https:" && /(^|\.)vinted\.(net|com|fr)$/.test(u.hostname);
  } catch {
    return false;
  }
}

const majority = <T extends string>(values: T[], fallback: T): { value: T; count: number } => {
  const counts = new Map<T, number>();
  for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1);
  let best: { value: T; count: number } = { value: fallback, count: 0 };
  for (const [value, count] of counts) if (count > best.count) best = { value, count };
  return best;
};

/**
 * « Apprendre de mon dressing » (retour d'Elias du 11 décembre 2026) : Selio regarde comment le vendeur organise
 * déjà ses photos sur Vinted. Pour chaque type d'article de son stock (annonces enregistrées depuis son dressing),
 * 3 couvertures au plus sont lues par l'IA (face, dos ou détail ; pliée, à plat, portée ou sur cintre) ; la réponse
 * la plus fréquente devient la règle proposée. Rien n'est enregistré : le vendeur valide.
 */
export async function learnPhotoRules(ctx: OrgContext, opts: { fetchImpl?: typeof fetch } = {}): Promise<LearnRulesResult> {
  requireAction(ctx, "org.update");
  const ai = ctx.services.ai as unknown as { classifyCover?: (orgId: string, image: string) => Promise<{ role: StudioPhotoRule["coverRole"]; style: StudioPhotoRule["coverStyle"] }> };
  if (typeof ai.classifyCover !== "function") throw new AppError("unavailable", "La lecture des photos n'est pas disponible sur ce serveur.", 503);
  const items = await withOrg(ctx, (tx) => repos.items.all(tx));
  return learnFromItems(items, (image) => ai.classifyCover!(ctx.orgId, image), opts.fetchImpl ?? globalThis.fetch);
}

type CoverRead = { role: StudioPhotoRule["coverRole"]; style: StudioPhotoRule["coverStyle"] };

/** Cœur de l'apprentissage, sans base de données : annonces du vendeur → règles proposées. */
export async function learnFromItems(items: readonly { title: string; category: string | null; photos: { url: string }[] }[], classify: (image: string) => Promise<CoverRead>, fetchImpl: typeof fetch): Promise<LearnRulesResult> {
  const byType = new Map<StockArticleType, string[]>();
  let skipped = 0;
  for (const item of items) {
    const cover = item.photos[0]?.url;
    if (!cover || !isVintedImage(cover)) { skipped++; continue; }
    const type = articleTypeOf(item as Parameters<typeof articleTypeOf>[0]);
    byType.set(type, [...(byType.get(type) ?? []), cover]);
  }
  const types = [...byType.entries()].filter(([type, covers]) => type !== "autre" && covers.length >= 2).sort((a, b) => b[1].length - a[1].length).slice(0, LEARN_MAX_TYPES);
  skipped += [...byType.entries()].filter(([type]) => !types.some(([t]) => t === type)).reduce((n, [, c]) => n + c.length, 0);
  const rules: LearnedRule[] = [];
  let analyzed = 0;
  for (const [type, covers] of types) {
    const reads: { role: StudioPhotoRule["coverRole"]; style: StudioPhotoRule["coverStyle"]; url: string }[] = [];
    for (const url of covers.slice(0, LEARN_COVERS_PER_TYPE)) {
      try {
        const res = await fetchImpl(url, { signal: AbortSignal.timeout(10_000) });
        if (!res.ok || !/^image\//.test(res.headers.get("content-type") ?? "")) continue;
        const bytes = new Uint8Array(await res.arrayBuffer());
        if (bytes.byteLength === 0 || bytes.byteLength > MAX_IMAGE_BYTES) continue;
        const read = await classify(Buffer.from(bytes).toString("base64"));
        reads.push({ ...read, url });
        analyzed++;
      } catch {
        // Photo illisible ou IA indisponible pour celle-ci : on passe à la suivante.
      }
    }
    if (reads.length === 0) continue;
    const role = majority(reads.map((r) => r.role), "front");
    const style = majority(reads.map((r) => r.style), "any");
    rules.push({ type, coverRole: role.value, coverStyle: style.value, label: STOCK_ARTICLE_TYPE_LABELS[type], examples: reads.map((r) => r.url), agreeing: Math.min(role.count, style.count) });
  }
  return { rules, analyzed, skipped };
}
