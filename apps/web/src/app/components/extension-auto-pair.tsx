import { useEffect } from "react";
import { can } from "@selio/domain";
import { useClient, useDataMode, useSession } from "../../lib/data/provider";
import { apiBaseUrl } from "../../lib/env";
import { startExtensionBridge } from "../../lib/extension-bridge";

/**
 * Association automatique de l'extension Selio, montée dans la mise en page de l'application : invisible, elle
 * relie l'extension dès que la personne est connectée (voir lib/extension-bridge.ts). Rien n'est affiché ici ; le
 * guide d'installation lit le même état.
 */
export function ExtensionAutoPair() {
  const mode = useDataMode();
  const client = useClient();
  const session = useSession().data ?? null;
  const orgId = session?.org.id ?? null;
  const canPair = session ? can(session.role, "tokens.manage") : false;
  useEffect(() => {
    if (typeof window === "undefined") return;
    return startExtensionBridge({
      win: window,
      session: orgId ? { orgId, canPair } : null,
      demo: mode === "demo",
      issueToken: () => client.issueExtensionPairingToken(),
      apiBaseUrl: apiBaseUrl || window.location.origin,
    });
  }, [mode, client, orgId, canPair]);
  return null;
}
