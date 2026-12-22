/**
 * En-têtes des appels à Vinted, les mêmes que le site de Vinted (et que Bleam) :
 * - jeton CSRF lu dans la page ; le nouveau site n'en met plus : on envoie alors le jeton public fixe du site web de
 *   Vinted (identique pour tous les visiteurs, ce n'est pas un secret) ;
 * - langue de la page, identifiant anonyme (cookie `anon_id`) ;
 * - passerelle api.vinted.* : `platform: web` et `x-next-app: marketplace-web`.
 * Envoyés à Vinted seulement, jamais à Selio.
 */
export const VINTED_WEB_CSRF = "75f6c9fa-dc8e-4e52-a000-e09dd4084b3e";

export function vintedHeaders(doc: Document, url: string, extra: Record<string, string> = {}): Record<string, string> {
  const csrf = doc.querySelector<HTMLMetaElement>('meta[name="csrf-token"]')?.content?.trim() || VINTED_WEB_CSRF;
  const anon = /(?:^|;\s*)anon_id=([^;]+)/.exec(doc.cookie ?? "")?.[1] ?? "";
  const locale = doc.querySelector<HTMLMetaElement>('meta[name="iso-locale"], meta[property="og:locale"]')?.content?.replace("_", "-") || doc.documentElement?.lang || "";
  let gateway = false;
  try {
    gateway = /^api\.vinted\./.test(new URL(url).hostname);
  } catch {
    gateway = false;
  }
  const h: Record<string, string> = { accept: gateway ? "application/json, text/plain, */*" : "application/json,text/plain,*/*,image/webp", "x-csrf-token": csrf };
  if (anon) h["x-anon-id"] = decodeURIComponent(anon);
  if (locale) h.locale = locale;
  if (gateway) Object.assign(h, { platform: "web", "x-next-app": "marketplace-web" });
  return { ...h, ...extra };
}
