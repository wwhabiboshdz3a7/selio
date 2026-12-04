import type { ReactNode } from "react";
import { Link } from "react-router";
import { Camera, Filter, Gauge, Lightbulb, LineChart } from "lucide-react";
import { SoonBadge, cn } from "@selio/ui";

/**
 * Selio Track expliqué simplement (vendeurs souvent débutants) : une phrase pour dire à quoi sert chaque outil,
 * une pour dire quoi en faire. Même texte sur le tableau de bord (guide) et en tête de chaque page (« En clair »).
 */
export type TrackTool = "filters" | "niches" | "photo" | "sales";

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

/** Trois conseils de suivi (retour d'Ibrahim §9), pour les débutants. */
export const TRACK_TIPS: { title: string; text: string }[] = [
  { title: "Suivez peu, mais précis", text: "5 à 10 filtres bien ciblés (une marque, un type d'article, une fourchette de prix) valent mieux que 50 filtres larges : les chiffres sont plus fiables et vous savez quoi acheter." },
  { title: "Regardez le délai de vente, pas seulement le prix", text: "Un article qui se vend en 3 jours à 25 € rapporte plus vite qu'un article qui reste 2 mois à 40 €. Visez les niches où ça part vite." },
  { title: "Revenez une fois par semaine", text: "Les prix bougent avec la saison : une doudoune ne se vend pas au même prix en octobre et en avril. Comparez la semaine avec la précédente avant d'acheter en lot." },
];

/** Questions prêtes pour l'assistant IA : niches, débuts, passage au bot. */
const ASK: { label: string; question: string; web?: boolean }[] = [
  { label: "Quelles niches pour débuter ?", question: "Je débute dans la revente sur Vinted : quelles niches (marque et type d'article) se vendent vite en ce moment, et à quel prix d'achat maximal ?", web: true },
  { label: "Comment créer mes premiers filtres ?", question: "Comment créer mes premiers filtres dans Selio Track pour suivre une niche ?" },
  { label: "Passer de Track au bot d'achat", question: "J'ai trouvé une niche qui marche dans Selio Track : comment en faire une recherche dans Selio Bot pour acheter les bonnes affaires ?" },
];

/** Conseils de suivi et accès à l'assistant IA, sur le tableau de bord de Track. */
export function TrackTipsAndAi({ className, onAsk }: { className?: string; onAsk: (question: string, web?: boolean) => void }) {
  return (
    <section aria-labelledby="track-tips" className={cn("grid gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]", className)} data-testid="track-tips">
      <div className="card p-5">
        <h2 id="track-tips" className="text-md font-bold text-text">3 conseils pour bien suivre</h2>
        <ol className="mt-3 flex flex-col gap-3">
          {TRACK_TIPS.map((t, i) => <li key={t.title} className="text-sm"><span className="font-semibold text-text">{i + 1}. {t.title}.</span> <span className="text-text-muted">{t.text}</span></li>)}
        </ol>
      </div>
      <div className="card flex flex-col gap-2 p-5" data-testid="track-ask-ai">
        <h2 className="text-md font-bold text-text">Demandez à l'IA de Selio</h2>
        <p className="text-sm text-text-muted">Elle vous explique, pas à pas, et peut chercher sur internet les tendances du moment.</p>
        {ASK.map((a) => <button key={a.label} type="button" onClick={() => onAsk(a.question, a.web)} className="rounded-md border border-border px-3 py-2 text-left text-sm font-medium text-text hover:border-accent hover:text-accent">{a.label}</button>)}
      </div>
    </section>
  );
}
