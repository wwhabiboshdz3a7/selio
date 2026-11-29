import type { Provider } from "@selio/contracts";
import type { Connector, ConnectorContext, ConnectorDescriptor, ConnectorTestResult } from "../types";

type ManualProvider = Extract<Provider, "leboncoin" | "vestiaire" | "ebay">;

const LABELS: Record<ManualProvider, string> = { leboncoin: "Leboncoin", vestiaire: "Vestiaire Collective", ebay: "eBay" };
const WHY: Record<ManualProvider, string> = {
  leboncoin: "Leboncoin n'ouvre pas d'API aux vendeurs particuliers",
  vestiaire: "Vestiaire Collective n'ouvre pas d'API aux vendeurs particuliers",
  ebay: "L'API eBay n'est pas branchée dans Selio",
};

/**
 * Canal MANUEL (Leboncoin, Vestiaire Collective, eBay) : un compte n'est qu'une étiquette pour ranger les annonces
 * par plateforme. Aucun appel réseau, aucune session, aucune automatisation : quand l'article est vendu ailleurs,
 * Selio crée une tâche « À retirer manuellement » avec le lien de l'annonce.
 */
export class ManualChannelConnector implements Connector {
  constructor(readonly provider: ManualProvider) {}

  describe(): ConnectorDescriptor {
    const label = LABELS[this.provider];
    const note = `${WHY[this.provider]} : canal manuel`;
    return {
      provider: this.provider,
      label: `${label} (manuel)`,
      description: `Rangez vos annonces ${label} dans Selio. ${WHY[this.provider]} : quand l'article est vendu ailleurs, Selio vous donne le lien de l'annonce à retirer vous-même.`,
      transport: "manual",
      experimental: false,
      capabilities: (["read_items", "read_conversations", "sync_orders", "prepare_message", "send_message", "shipping_document"] as const).map((capability) => ({ capability, state: "unavailable" as const, note })),
      configFields: [],
      verificationNotes: ["Aucun appel à la plateforme, aucune collecte de session : rien à vérifier en réel."],
    };
  }

  async test(ctx: ConnectorContext): Promise<ConnectorTestResult> {
    return {
      ok: true, status: "ready", capabilities: this.describe().capabilities, testedAt: ctx.now.toISOString(), simulated: false,
      message: `Canal manuel ${LABELS[this.provider]} : rien à tester, aucune connexion n'est faite.`,
    };
  }
}
