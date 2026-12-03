import type { ReactNode } from "react";
import { Link } from "react-router";
import { Camera, Filter, Gauge, Lightbulb, LineChart, Users } from "lucide-react";
import { SoonBadge, cn } from "@selio/ui";

/**
 * Selio Track expliqué simplement (vendeurs souvent débutants) : une phrase pour dire à quoi sert chaque outil,
 * une pour dire quoi en faire. Même texte sur le tableau de bord (guide) et en tête de chaque page (« En clair »).
 */
export type TrackTool = "filters" | "niches" | "photo" | "sales" | "sellers";

export const TRACK_GUIDE: Record<TrackTool, { title: string; href: string; icon: ReactNode; what: string; use: string; soon?: boolean }> = {
  filters: {
    title: "Filtres suivis",
    href: "/track/filtres",
    icon: <Filter />,
    what: "Une recherche Vinted que Selio regarde pour vous toutes les 2 heures (par exemple « jean Levi's femme, taille 38 »).",
    use: "Vous voyez si le prix monte ou baisse et combien d'annonces partent : c'est le bon moment pour vendre, ou pas.",
  },
  niches: {
    title: "Scan de niche",
    href: "/track/niches",
    icon: <Gauge />,
    what: "Une note sur 100 pour une marque dans une catégorie (par exemple « Nike · baskets ») : est-ce que ça se vend, vite et bien ?",
    use: "Au-dessus de 70, foncez ; en dessous de 40, évitez d'en acheter pour revendre.",
  },
  photo: {
    title: "Recherche par photo",
    href: "/track/photo",
    icon: <Camera />,
    what: "Prenez un article en photo : Selio reconnaît la marque, le type et l'état.",
    use: "Il vous donne le prix auquel il se revend, avant même de l'acheter en friperie ou en vide-grenier.",
  },
  sales: {
    title: "Flux des ventes",
    href: "/track/ventes",
    icon: <LineChart />,
    what: "Ce qui vient de se vendre sur Vinted, par marque et catégorie, avec le prix habituel.",
    use: "Vous repérez les marques qui partent en ce moment, sans jamais voir de vendeur ni d'annonce précise.",
  },
  sellers: {
    title: "Vendeurs concurrents",
    href: "/track/vendeurs",
    icon: <Users />,
    what: "Comparer votre boutique à celle d'autres vendeurs.",
    use: "Pas encore disponible : la loi sur les données personnelles doit d'abord être vérifiée.",
    soon: true,
  },
};

/** Tableau de bord : « Comprendre Track en 1 minute ». */
export function TrackGuide({ className }: { className?: string }) {
  return (
    <section aria-labelledby="track-guide" className={className}>
      <h2 id="track-guide" className="mb-3 text-lg font-bold text-text">Comprendre Track en 1 minute</h2>
      <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {(Object.keys(TRACK_GUIDE) as TrackTool[]).map((k) => {
          const g = TRACK_GUIDE[k];
          return (
            <li key={k}>
              <Link to={g.href} className={cn("card flex h-full flex-col gap-2 p-4 hover:border-accent", g.soon && "border-dashed")}>
                <span className="flex flex-wrap items-center gap-2 text-md font-bold text-text"><span className="text-accent [&>svg]:size-5" aria-hidden>{g.icon}</span>{g.title}{g.soon ? <SoonBadge /> : null}</span>
                <span className="text-sm text-text">{g.what}</span>
                <span className="text-sm text-text-muted">{g.use}</span>
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** En tête d'une page Track : à quoi sert cet outil, en deux phrases. */
export function TrackInPlainWords({ tool, className }: { tool: TrackTool; className?: string }) {
  const g = TRACK_GUIDE[tool];
  return (
    <aside className={cn("mb-6 flex items-start gap-3 rounded-lg border border-accent/30 bg-accent-soft/40 p-4", className)} aria-label="En clair" data-testid="track-plain-words">
      <Lightbulb className="mt-0.5 size-5 shrink-0 text-accent" aria-hidden />
      <p className="text-base text-text"><strong className="font-bold">En clair :</strong> {g.what} <span className="text-text-muted">{g.use}</span></p>
    </aside>
  );
}
