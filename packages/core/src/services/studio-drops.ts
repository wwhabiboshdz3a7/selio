import { STUDIO_DROP_KEY_RE, STUDIO_DROP_TTL_DAYS, studioDropCreate, type StudioDrop } from "@selio/contracts";
import { repos } from "@selio/db";
import { AppError, requireAction, withOrg, type OrgContext, type Services } from "../context";

/**
 * Dépôt de photos de Studio (téléphone → PC). Une personne de l'équipe (le photographe, rôle « contributeur
 * photos » compris) prend les photos d'un article sur son téléphone : elles sont réduites par le téléphone,
 * envoyées dans le stockage de l'organisation (`POST /api/uploads/presign`, sorte « studio-photo »), puis
 * regroupées en un LOT. Au PC, la personne qui fait les annonces retrouve les lots du compte et ouvre Studio
 * avec les photos d'un lot. Temporaire : un lot (ligne et photos) est effacé 7 jours après le dépôt par la
 * rétention du worker, ou plus tôt à la main. Droits : « studio.generate » (titulaire, administrateur,
 * exécuteur, contributeur photos). Audit : `studio.drop_created`, `studio.drop_opened`, `studio.drop_deleted`.
 */

/** Une clé de photo du dépôt appartient-elle à l'organisation ? (`org/<orgId>/studio-photo/<id>.<ext>`) */
export function dropKeyBelongsToOrg(key: string, orgId: string): boolean {
  return STUDIO_DROP_KEY_RE.test(key) && key.startsWith(`org/${orgId}/studio-photo/`);
}

export async function listDrops(ctx: OrgContext): Promise<StudioDrop[]> {
  requireAction(ctx, "studio.generate");
  return withOrg(ctx, (tx) => repos.studioDrops.list(tx, ctx.services.now().toISOString()));
}

export async function createDrop(ctx: OrgContext, raw: unknown): Promise<StudioDrop> {
  requireAction(ctx, "studio.generate");
  const parsed = studioDropCreate.safeParse(raw ?? {});
  if (!parsed.success) throw new AppError("validation", parsed.error.issues[0]?.message ?? "Lot de photos invalide.", 400);
  const keys = [...new Set(parsed.data.keys)];
  // Seules les photos envoyées par l'organisation pour Studio : jamais une clé d'une autre organisation.
  if (keys.some((k) => !dropKeyBelongsToOrg(k, ctx.orgId))) throw new AppError("forbidden", "Une des photos n'appartient pas à votre organisation.", 403);
  const now = ctx.services.now();
  const expiresAt = new Date(now.getTime() + STUDIO_DROP_TTL_DAYS * 86_400_000);
  return withOrg(ctx, async (tx) => {
    const drop = await repos.studioDrops.create(tx, { title: parsed.data.title, note: parsed.data.note, photoKeys: keys, createdBy: ctx.userId, createdAt: now.toISOString(), expiresAt: expiresAt.toISOString() });
    await repos.audit.add(tx, { actorUserId: ctx.userId, action: "studio.drop_created", targetType: "studio_drop", targetId: drop.id, meta: { photos: keys.length }, ip: ctx.ip });
    return (await repos.studioDrops.byId(tx, drop.id)) ?? drop;
  });
}

/** Lot ouvert dans Studio par le PC : noté (date, auteur) une seule fois ; le lot reste jusqu'à son effacement. */
export async function openDrop(ctx: OrgContext, id: string): Promise<StudioDrop> {
  requireAction(ctx, "studio.generate");
  const now = ctx.services.now().toISOString();
  return withOrg(ctx, async (tx) => {
    const existing = await repos.studioDrops.byId(tx, id);
    if (!existing || existing.expiresAt <= now) throw new AppError("not_found", "Lot de photos introuvable (déjà effacé ?).", 404);
    const drop = existing.usedAt ? existing : await repos.studioDrops.markUsed(tx, id, ctx.userId, now);
    if (!existing.usedAt) await repos.audit.add(tx, { actorUserId: ctx.userId, action: "studio.drop_opened", targetType: "studio_drop", targetId: id, meta: { photos: existing.photoKeys.length }, ip: ctx.ip });
    return (await repos.studioDrops.byId(tx, id)) ?? drop ?? existing;
  });
}

async function deleteObjects(services: Services, orgId: string, keys: readonly string[]): Promise<{ deleted: number; failed: number }> {
  const store = services.studio?.photos;
  let deleted = 0;
  let failed = 0;
  if (!store?.delete) return { deleted, failed };
  for (const key of keys) {
    if (!dropKeyBelongsToOrg(key, orgId)) continue;
    try {
      await store.delete(key);
      deleted++;
    } catch {
      failed++;
    }
  }
  return { deleted, failed };
}

/** Suppression à la main d'un lot, avec ses photos (jamais bloquant si le stockage refuse un effacement). */
export async function deleteDrop(ctx: OrgContext, id: string): Promise<{ deleted: true; photosDeleted: number }> {
  requireAction(ctx, "studio.generate");
  const removed = await withOrg(ctx, async (tx) => {
    const r = await repos.studioDrops.remove(tx, id);
    if (!r) throw new AppError("not_found", "Lot de photos introuvable (déjà effacé ?).", 404);
    await repos.audit.add(tx, { actorUserId: ctx.userId, action: "studio.drop_deleted", targetType: "studio_drop", targetId: id, meta: { photos: r.photoKeys.length }, ip: ctx.ip });
    return r;
  });
  const objects = await deleteObjects(ctx.services, ctx.orgId, removed.photoKeys);
  return { deleted: true, photosDeleted: objects.deleted };
}

/** Rétention (worker) : lots de plus de 7 jours effacés, avec leurs photos. */
export async function purgeExpiredDrops(services: Services, orgId: string, now: Date = services.now()): Promise<{ drops: number; objectsDeleted: number; objectsFailed: number }> {
  const { drops, keys } = await services.db.withOrg(orgId, (tx) => repos.studioDrops.purgeExpired(tx, now.toISOString()));
  const objects = await deleteObjects(services, orgId, keys);
  return { drops, objectsDeleted: objects.deleted, objectsFailed: objects.failed };
}
