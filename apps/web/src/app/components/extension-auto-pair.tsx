import { useEffect, useState } from "react";
import { useLocation } from "react-router";
import { X } from "lucide-react";
import { IconButton } from "@selio/ui";
import { can } from "@selio/domain";
import { useClient, useDataMode, useSession } from "../../lib/data/provider";
import { apiBaseUrl } from "../../lib/env";
import { startExtensionBridge, useExtensionBridge } from "../../lib/extension-bridge";
import { ExtensionStatus } from "./extension-setup";

/**
 * Association automatique de l'extension Selio, montée dans la mise en page de l'application : invisible, elle
 * relie l'extension dès que la personne est connectée (voir lib/extension-bridge.ts). En cas d'échec (ou d'extension
 * trop ancienne), un encart s'affiche sur toutes les pages : message clair, « Réessayer », repli par jeton. Sinon rien.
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
  const bridge = useExtensionBridge();
  const [hidden, setHidden] = useState(false);
  const { pathname } = useLocation();
  useEffect(() => { setHidden(false); }, [bridge.status]);
  // Démarrage et Comptes Vinted affichent déjà l'état complet de l'extension.
  if (hidden || (bridge.status !== "error" && bridge.status !== "outdated") || pathname.startsWith("/app/onboarding")) return null;
  return (
    <aside className="fixed bottom-4 left-4 z-50 w-[min(420px,calc(100vw-2rem))] rounded-lg border border-border bg-surface p-3 shadow-lg" aria-label="Liaison de l'extension Selio" data-testid="extension-pair-alert">
      <div className="mb-2 flex items-center justify-between gap-2">
        <p className="text-sm font-semibold text-text">Extension Selio</p>
        <IconButton label="Masquer" variant="ghost" size="sm" onClick={() => setHidden(true)}><X /></IconButton>
      </div>
      <ExtensionStatus />
    </aside>
  );
}
