/**
 * Nouvelle version de l'extension publiée sur le site Selio (zip refait à chaque déploiement Netlify depuis main) :
 * le service worker lit `/extension/selio-extension.json` au démarrage et toutes les 6 h, et signale la mise à jour
 * (pastille « ↑ » sur l'icône, bandeau dans le popup avec le lien de téléchargement). Une extension installée hors
 * Chrome Web Store ne peut pas se remplacer elle-même : la personne retélécharge le zip (le Store, lui, met à jour seul).
 */
export const UPDATE_CHECK_ALARM = "selio-update-check";

export interface UpdateInfo { latest: string; downloadUrl: string; checkedAt: string }

/** a > b pour des versions « 1.2.3 ». */
export function isNewer(a: string, b: string): boolean {
  const pa = a.split(".").map((n) => Number.parseInt(n, 10) || 0);
  const pb = b.split(".").map((n) => Number.parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d > 0;
  }
  return false;
}

/** Version publiée sur le site si elle est plus récente que celle installée ; null sinon (ou site injoignable). */
export async function checkForUpdate(siteUrl: string | null, current: string, fetchImpl: typeof fetch = fetch, now = () => new Date()): Promise<UpdateInfo | null> {
  if (!siteUrl || !/^https:\/\//.test(siteUrl)) return null;
  const base = siteUrl.replace(/\/+$/, "");
  try {
    const res = await fetchImpl(`${base}/extension/selio-extension.json`, { cache: "no-store" });
    if (!res.ok) return null;
    const info = (await res.json()) as { version?: unknown };
    if (typeof info.version !== "string" || !/^\d+(\.\d+){0,3}$/.test(info.version)) return null;
    return isNewer(info.version, current) ? { latest: info.version, downloadUrl: `${base}/extension/selio-extension.zip`, checkedAt: now().toISOString() } : null;
  } catch {
    return null;
  }
}
