import type { Connector, ConnectorContext, ConnectorDescriptor, ConnectorTestResult } from "../types";
import { parseEtsyTokens } from "./client";

const NO_SYNC = "Hors périmètre : Selio ne lit ni la messagerie ni les commandes Etsy";

/**
 * Compte Etsy (API officielle Open API v3). Le connecteur ne fait AUCUN appel à Etsy dans `test()` : il dit ce
 * qui est configuré (boutique, jetons OAuth). Le seul appel réel est le retrait d'une annonce vendue ailleurs
 * (`EtsyClient.deactivateListing`), fait par le service de synchronisation du stock quand tout est relié.
 */
export class EtsyConnector implements Connector {
  readonly provider = "etsy" as const;

  describe(): ConnectorDescriptor {
    return {
      provider: "etsy",
      label: "Etsy (API officielle)",
      description: "Boutique Etsy reliée par l'API officielle (OAuth) : quand un article est vendu ailleurs, Selio désactive son annonce Etsy. Sans application Etsy configurée, le retrait reste une tâche manuelle.",
      transport: "server",
      experimental: true,
      capabilities: [
        { capability: "read_items", state: "unavailable", note: "Les annonces Etsy se lient à la main à un article (lien ou numéro)" },
        { capability: "read_conversations", state: "unavailable", note: NO_SYNC },
        { capability: "sync_orders", state: "unavailable", note: `${NO_SYNC} : indiquez « Vendu sur Etsy » sur l'article` },
        { capability: "prepare_message", state: "unavailable", note: NO_SYNC },
        { capability: "send_message", state: "unavailable", note: NO_SYNC },
        { capability: "shipping_document", state: "unavailable", note: "Le bordereau reste généré par Etsy" },
      ],
      configFields: [
        { key: "shopId", label: "Identifiant de boutique Etsy", secret: false, help: "Rempli automatiquement quand vous reliez votre boutique (bouton « Relier à Etsy »)." },
      ],
      verificationNotes: [
        "Appels écrits d'après la documentation publique d'Etsy (Open API v3), non vérifiés sur un vrai compte.",
        "Nécessite l'application Etsy de Selio (ETSY_API_KEY, ETSY_SHARED_SECRET, ETSY_REDIRECT_URI) : à créer par Ibrahim sur developers.etsy.com.",
        "Les jetons OAuth du vendeur sont chiffrés côté serveur ; jamais de mot de passe Etsy.",
      ],
    };
  }

  async test(ctx: ConnectorContext): Promise<ConnectorTestResult> {
    const tokens = parseEtsyTokens(ctx.secret);
    const shopId = typeof ctx.config.shopId === "string" && /^\d{1,20}$/.test(ctx.config.shopId) ? ctx.config.shopId : null;
    const caps = this.describe().capabilities;
    const base = { capabilities: caps, testedAt: ctx.now.toISOString(), simulated: false };
    if (!tokens) return { ...base, ok: false, status: "not_configured", message: "Boutique Etsy non reliée : utilisez « Relier à Etsy ». En attendant, les retraits sur Etsy sont des tâches manuelles." };
    if (!shopId) return { ...base, ok: false, status: "degraded", message: "Jetons Etsy présents mais boutique inconnue : reliez à nouveau votre boutique." };
    return { ...base, ok: true, status: "connected", message: "Boutique Etsy reliée par l'API officielle (aucun appel fait pendant ce test)." };
  }
}
