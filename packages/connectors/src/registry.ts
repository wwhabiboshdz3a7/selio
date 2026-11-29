import type { Provider } from "@selio/contracts";
import { DemoConnector } from "./demo/simulator";
import { VintedExtensionConnector } from "./vinted/connector";
import { VintedProConnector } from "./vinted-pro/connector";
import { EtsyConnector } from "./etsy/connector";
import { ManualChannelConnector } from "./manual/connector";
import type { Connector, ConnectorDescriptor } from "./types";

const registry: Record<Provider, () => Connector> = {
  demo: () => new DemoConnector(),
  vinted: () => new VintedExtensionConnector(),
  // Voie officielle des comptes Pro : squelette sans appel tant que l'accès n'est pas obtenu (vinted-pro/README.md).
  vinted_pro: () => new VintedProConnector(),
  // Multi-canal (D67) : Etsy par l'API officielle (si configurée), les autres canaux en manuel (aucun appel).
  etsy: () => new EtsyConnector(),
  leboncoin: () => new ManualChannelConnector("leboncoin"),
  vestiaire: () => new ManualChannelConnector("vestiaire"),
  ebay: () => new ManualChannelConnector("ebay"),
};

const instances = new Map<Provider, Connector>();

export function getConnector(provider: Provider): Connector {
  let c = instances.get(provider);
  if (!c) {
    c = registry[provider]();
    instances.set(provider, c);
  }
  return c;
}

export function describeConnectors(): ConnectorDescriptor[] {
  return (Object.keys(registry) as Provider[]).map((p) => getConnector(p).describe());
}
