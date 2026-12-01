import { useState } from "react";
import { useLocation } from "react-router";
import { MessageCircleQuestion } from "lucide-react";
import { Dialog } from "@selio/ui";
import { HelpAskPanel } from "../../components/help";
import { useClient, useData } from "../../lib/data/provider";

/** Questions « comment faire » proposées à l'ouverture. */
export const ASSISTANT_SUGGESTIONS = [
  "Comment baisser le prix d'une annonce ?",
  "Comment activer le bot qui répond aux acheteurs ?",
  "Comment créer une annonce avec Studio ?",
  "Comment envoyer les photos du téléphone au PC ?",
] as const;

/**
 * Assistant Selio, accessible depuis chaque page de l'application : « je veux faire ça, comment faire ? ».
 * Réponse rédigée par l'IA de texte à partir de l'aide de Selio (FAQ et tutoriels pas à pas), avec le bouton
 * vers la page où agir ; en démonstration, réponse tirée de la FAQ. Absent de la page Aide (même outil).
 */
export function AssistantLauncher() {
  const [open, setOpen] = useState(false);
  const client = useClient();
  const { mode } = useData();
  const { pathname } = useLocation();
  if (pathname.startsWith("/app/help")) return null;
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label="Assistant Selio : poser une question"
        data-testid="assistant-launcher"
        className="press fixed right-4 z-40 inline-flex items-center gap-2 rounded-full bg-accent px-4 py-3 text-sm font-medium text-white shadow-lg md:right-6"
        style={{ bottom: "calc(var(--dock-offset, 0px) + 1rem)" }}
      >
        <MessageCircleQuestion className="size-5" aria-hidden />
        <span className="max-sm:sr-only">Assistant</span>
      </button>
      <Dialog open={open} onClose={() => setOpen(false)} title="Assistant Selio" description="Dites ce que vous voulez faire : l'assistant vous explique comment, étape par étape." size="lg">
        <HelpAskPanel
          engine={mode === "demo" ? "local" : "ai"}
          ask={(q) => client.askHelp(q)}
          sourceHref={(id) => `/app/help#${id}`}
          suggestions={ASSISTANT_SUGGESTIONS}
          actionLinks
          title="Je veux faire…"
          intro={mode === "demo" ? "Démonstration : la réponse est tirée de l'aide de Selio, sans IA." : "L'IA rédige la réponse à partir de l'aide de Selio et vous amène à la bonne page."}
          className="border-0 p-0 shadow-none md:p-0"
        />
      </Dialog>
    </>
  );
}
