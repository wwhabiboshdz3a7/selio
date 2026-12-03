import type { GeneratorPhoto } from "@selio/contracts";
import { reducePhoto, type ImageReduceDeps, browserImageDeps } from "./reduce";

/**
 * Performance de Studio (décembre 2026) : ce que le navigateur fait pour alléger les requêtes.
 *
 * - La rédaction de l'annonce n'a besoin que de l'aspect (couleur, coupe, état) : 2 photos au plus,
 *   réduites à 640 px, au lieu de 4 photos de 1 024 px renvoyées à chaque article. L'étiquette et le mètre,
 *   qui demandent de la netteté, gardent leurs 1 024 px pour la préparation.
 * - Le mode rapide traite 2 articles à la fois (la file de l'IA en sert 2 en parallèle sur le serveur).
 */
export const DESCRIPTION_MAX_PHOTOS = 2;
export const DESCRIPTION_MAX_SIDE_PX = 640;
export const DESCRIPTION_JPEG_QUALITY = 0.75;
export const QUICK_MODE_CONCURRENCY = 2;

/** Réduit une photo pour la rédaction (640 px). En cas d'échec (navigateur sans canvas), la photo d'origine part. */
export async function shrinkForDescription(photo: GeneratorPhoto, deps: ImageReduceDeps = browserImageDeps): Promise<GeneratorPhoto> {
  try {
    const blob = await (await fetch(photo.url)).blob();
    const small = await reducePhoto(new File([blob], photo.alt || "photo.jpg", { type: blob.type || "image/jpeg" }), { maxSide: DESCRIPTION_MAX_SIDE_PX, quality: DESCRIPTION_JPEG_QUALITY }, deps);
    // Jamais plus lourde que l'originale.
    return small.url.length < photo.url.length ? { id: photo.id, url: small.url, alt: photo.alt } : photo;
  } catch {
    return photo;
  }
}

/** Photos envoyées pour rédiger l'annonce : les premières (couverture d'abord), réduites. */
export async function descriptionPhotos(photos: readonly GeneratorPhoto[], deps?: ImageReduceDeps): Promise<GeneratorPhoto[]> {
  return Promise.all(photos.slice(0, DESCRIPTION_MAX_PHOTOS).map((p) => shrinkForDescription(p, deps)));
}

/** Applique `fn` à chaque élément, `limit` à la fois, résultats dans l'ordre d'origine. */
export async function mapLimit<T, R>(items: readonly T[], limit: number, fn: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]!, i);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, worker));
  return out;
}
