import { cn } from "@selio/ui";

/**
 * Texte d'une réponse (aide, assistant) : paragraphes séparés par une ligne vide ; un paragraphe qui commence par
 * « 1. », « 2. »… devient une étape numérotée (numéro dans une pastille). Texte brut seulement : jamais de HTML.
 */
const STEP = /^(\d{1,2})\.\s+([\s\S]+)$/;

export function AnswerText({ text, className, format = (s: string) => s, caretLast = false }: { text: string; className?: string; format?: (s: string) => string; caretLast?: boolean }) {
  const parts = text.split(/\n{2,}/);
  return (
    <div className={cn("flex flex-col gap-2", className)}>
      {parts.map((p, i) => {
        const caret = caretLast && i === parts.length - 1 ? "as-caret" : undefined;
        const m = STEP.exec(p.trim());
        if (!m) return <p key={i} className={caret}>{format(p)}</p>;
        return (
          <div key={i} className="flex items-start gap-2.5" data-testid="answer-step">
            <span className="num mt-px inline-flex size-5 shrink-0 items-center justify-center rounded-full bg-accent-soft text-[11px] font-bold text-accent" aria-hidden>{m[1]}</span>
            <p className={cn("min-w-0 flex-1", caret)}><span className="sr-only">Étape {m[1]} : </span>{format(m[2]!)}</p>
          </div>
        );
      })}
    </div>
  );
}
