/** Logo officiel Selio (mêmes fichiers que le site) : noir sur fond clair, blanc sur fond sombre. */
export function BrandLogo({ height = 22 }: { height?: number }) {
  return (
    <span className="inline-flex items-center" style={{ height }}>
      <img src="brand/logo-noir.png" alt="Selio" style={{ height, width: "auto" }} className="block dark:hidden" />
      <img src="brand/logo-blanc.png" alt="" aria-hidden style={{ height, width: "auto" }} className="hidden dark:block" />
    </span>
  );
}

/** Ligne d'état : libellé à gauche, valeur à droite, pastille de couleur. */
export function StatusLine({ label, value, tone, testId }: { label: string; value: string; tone: "ok" | "off" | "bad"; testId?: string }) {
  const dot = tone === "ok" ? "bg-success" : tone === "bad" ? "bg-danger" : "bg-border-strong";
  return (
    <div className="flex items-center justify-between gap-3 py-2.5" data-testid={testId} data-tone={tone}>
      <span className="text-sm text-text-muted">{label}</span>
      <span className="flex min-w-0 items-center gap-2 text-sm font-medium text-text">
        <span className={`size-2 shrink-0 rounded-full ${dot}`} aria-hidden />
        <span className="truncate">{value}</span>
      </span>
    </div>
  );
}
