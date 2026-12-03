/**
 * Composants de la charte visuelle v3.1 (décembre 2026), partagés par toute l'application :
 * carte stat, carte décision, interrupteur Oui / Non, badge « Bientôt disponible ».
 *
 * Règles : gros chiffres en gras, décisions écrites en une phrase, cartes encre ou contrastées,
 * jamais de gris clair sur blanc, un retour (« tink ») quand l'utilisateur valide.
 */
import type { ReactNode } from "react";
import { CheckCircle2, Clock, OctagonAlert, TriangleAlert } from "lucide-react";
import { cn } from "../lib/cn";
import { feedback } from "../lib/feedback";

/* ------------------------------------------------------------------------ */
/* Carte stat                                                                */
/* ------------------------------------------------------------------------ */

export type StatCardTone = "strong" | "light" | "accent";
export type StatTrend = "up" | "down" | "flat";

export interface StatCardProps {
  label: ReactNode;
  /** Le chiffre clé, affiché en très grand et en gras. */
  value: ReactNode;
  /** Variation ou précision courte, sous le chiffre (« +12 % sur 7 jours »). */
  delta?: ReactNode;
  /** Sens de la variation : colore la ligne delta (vert, rouge, neutre). */
  trend?: StatTrend;
  /** Phrase d'explication simple pour un débutant. */
  hint?: ReactNode;
  /** « strong » (défaut) : carte encre ; « light » : carte claire à filet appuyé ; « accent » : améthyste. */
  tone?: StatCardTone;
  icon?: ReactNode;
  /** Lien ou bouton en pied de carte. */
  action?: ReactNode;
  className?: string;
}

const statTone: Record<StatCardTone, string> = {
  strong: "card-strong",
  light: "card border-border-strong",
  accent: "rounded-lg border border-transparent bg-brand text-white",
};

/** Carte stat : libellé, chiffre clé en très grand et en gras, variation colorée, explication. */
export function StatCard({ label, value, delta, trend = "flat", hint, tone = "strong", icon, action, className }: StatCardProps) {
  const onDark = tone !== "light";
  const trendClass =
    trend === "up"
      ? onDark ? "text-strong-success" : "text-success"
      : trend === "down"
        ? onDark ? "text-strong-danger" : "text-danger"
        : onDark ? "text-on-strong-muted" : "text-text-muted";
  return (
    <div data-tone={tone} className={cn("flex min-w-0 flex-col p-5 md:p-6", statTone[tone], className)}>
      <div className="flex items-start justify-between gap-3">
        <p className={cn("text-base font-semibold", onDark ? "text-on-strong-muted" : "text-text-muted")}>{label}</p>
        {icon ? <span className={cn("shrink-0 [&>svg]:size-5", onDark ? "text-on-strong-muted" : "text-text-muted")} aria-hidden>{icon}</span> : null}
      </div>
      <div className={cn("figure mt-2 text-3xl leading-none max-sm:text-2xl", onDark ? "text-on-strong" : "text-text")}>{value}</div>
      {delta ? <p className={cn("num mt-2 text-base font-bold", trendClass)}>{delta}</p> : null}
      {hint ? <p className={cn("mt-2 text-sm", onDark ? "text-on-strong-muted" : "text-text-muted")}>{hint}</p> : null}
      {action ? <div className="mt-auto pt-4">{action}</div> : null}
    </div>
  );
}

/* ------------------------------------------------------------------------ */
/* Carte décision                                                            */
/* ------------------------------------------------------------------------ */

export type DecisionVerdict = "go" | "wait" | "stop" | "info";

export interface DecisionCardProps {
  /** Le verdict : « go » (on y va), « wait » (à surveiller), « stop » (non), « info » (neutre, carte encre). */
  verdict: DecisionVerdict;
  /** La décision en une phrase courte, affichée en gras (« Prix dans la fourchette : publiez »). */
  title: ReactNode;
  /** Pourquoi, en une ou deux phrases simples. */
  reason?: ReactNode;
  /** Chiffre qui appuie la décision (« 24 € – 31 € »). */
  figure?: ReactNode;
  /** Boutons d'action (un seul principal). */
  actions?: ReactNode;
  className?: string;
}

const verdictStyle: Record<DecisionVerdict, { box: string; icon: ReactNode; label: string }> = {
  go: { box: "bg-decision-go text-white border-transparent", icon: <CheckCircle2 />, label: "Feu vert" },
  wait: { box: "bg-decision-wait text-white border-transparent", icon: <TriangleAlert />, label: "Attention" },
  stop: { box: "bg-decision-stop text-white border-transparent", icon: <OctagonAlert />, label: "À corriger" },
  info: { box: "bg-surface-strong text-on-strong border-border-on-strong", icon: <Clock />, label: "À savoir" },
};

/** Carte décision : fond franc selon le verdict, décision en gras, raison simple, action. */
export function DecisionCard({ verdict, title, reason, figure, actions, className }: DecisionCardProps) {
  const v = verdictStyle[verdict];
  return (
    <section
      role={verdict === "stop" ? "alert" : "status"}
      data-verdict={verdict}
      className={cn("flex min-w-0 flex-col gap-3 rounded-lg border p-5 md:p-6", v.box, className)}
    >
      <div className="flex items-start gap-3">
        <span className="mt-0.5 shrink-0 [&>svg]:size-6" aria-hidden>{v.icon}</span>
        <div className="min-w-0 flex-1">
          <p className="sr-only">{v.label} :</p>
          <p className="text-lg font-bold">{title}</p>
          {reason ? <p className="mt-1 text-base text-white/90">{reason}</p> : null}
        </div>
        {figure ? <div className="figure shrink-0 text-xl">{figure}</div> : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </section>
  );
}

/* ------------------------------------------------------------------------ */
/* Interrupteur Oui / Non                                                    */
/* ------------------------------------------------------------------------ */

export interface SwitchProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  /** La question, posée simplement (« Remettre en ligne les articles vendus ? »). */
  label: ReactNode;
  description?: ReactNode;
  disabled?: boolean;
  /** Textes de l'état (par défaut « Oui » / « Non »). */
  onLabel?: string;
  offLabel?: string;
  /** Joue le « tink » de validation au changement (oui par défaut). */
  sound?: boolean;
  className?: string;
}

/**
 * Interrupteur de la charte : grand (cible tactile de 44 px), état écrit en clair (« Oui » / « Non »),
 * tink et micro-vibration au changement. Pour un réglage qui s'applique tout de suite.
 */
export function Switch({ checked, onChange, label, description, disabled, onLabel = "Oui", offLabel = "Non", sound = true, className }: SwitchProps) {
  return (
    <label className={cn("flex cursor-pointer items-center justify-between gap-4", disabled && "cursor-not-allowed opacity-60", className)}>
      <span className="min-w-0">
        <span className="block text-md font-semibold text-text">{label}</span>
        {description ? <span className="mt-0.5 block text-sm text-text-muted">{description}</span> : null}
      </span>
      <span className="flex shrink-0 items-center gap-2.5">
        <span aria-hidden className={cn("min-w-[2.5ch] text-right text-base font-bold", checked ? "text-text" : "text-text-muted")}>
          {checked ? onLabel : offLabel}
        </span>
        <SwitchTrack checked={checked} disabled={disabled} sound={sound} onChange={onChange} size="lg" />
      </span>
    </label>
  );
}

/** Le rail de l'interrupteur seul (sans libellé), partagé avec <Toggle>. */
export function SwitchTrack({
  checked,
  onChange,
  disabled,
  sound = true,
  size = "md",
  "aria-label": ariaLabel,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  sound?: boolean;
  size?: "md" | "lg";
  "aria-label"?: string;
}) {
  const lg = size === "lg";
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      disabled={disabled}
      onClick={() => {
        if (sound) feedback(checked ? "tink" : "success");
        onChange(!checked);
      }}
      className={cn(
        "tap-target relative shrink-0 rounded-full transition-colors",
        lg ? "h-8 w-14" : "h-6 w-11",
        checked ? "bg-success" : "bg-gray-400",
      )}
    >
      <span
        aria-hidden
        className={cn(
          "absolute top-1 left-1 rounded-full bg-white shadow-sm transition-transform",
          lg ? "size-6" : "size-4",
          checked && (lg ? "translate-x-6" : "translate-x-5"),
        )}
      />
    </button>
  );
}

/* ------------------------------------------------------------------------ */
/* Bientôt disponible                                                        */
/* ------------------------------------------------------------------------ */

/** Badge « Bientôt disponible » : pour toute fonction pas encore prête (jamais un bouton qui ne marche pas). */
export function SoonBadge({ className, label = "Bientôt disponible" }: { className?: string; label?: string }) {
  return (
    <span
      className={cn(
        "inline-flex h-6 items-center gap-1.5 rounded-full border border-gold bg-gold-soft px-2.5 text-xs font-bold whitespace-nowrap text-gold-text",
        className,
      )}
    >
      <Clock className="size-3.5" aria-hidden />
      {label}
    </span>
  );
}

/**
 * Bloc « Bientôt disponible » : remplace une fonction pas encore prête. Le contenu n'est ni cliquable
 * ni lisible par un lecteur d'écran, seul le titre et l'explication le sont.
 */
export function ComingSoon({ title, description, className }: { title: ReactNode; description?: ReactNode; className?: string }) {
  return (
    <div className={cn("card flex flex-col items-start gap-2 border-dashed border-border-strong p-5", className)}>
      <SoonBadge />
      <p className="text-md font-semibold text-text">{title}</p>
      {description ? <p className="text-sm text-text-muted">{description}</p> : null}
    </div>
  );
}
