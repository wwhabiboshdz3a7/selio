import tokensCss from "@selio/ui/styles/tokens.css?raw";

/**
 * Feuille de style du panneau (shadow DOM fermé, monde isolé). Les couleurs viennent des RÔLES de la charte
 * (`packages/ui/src/styles/tokens.css`, embarqué tel quel et rattaché à `:host`) : aucun hex dans les
 * règles ci-dessous. Clair et sombre suivent le système, comme l'application.
 */

/** Variables de tokens.css rattachées à l'hôte du panneau (`:root` n'existe pas dans un shadow DOM). */
export function scopeTokens(css: string): string {
  const variables = css.split("/* ---- Base")[0] ?? css;
  return variables
    .replace(/:root:not\(\[data-theme="light"\]\)/g, ":host")
    .replace(/:root\[data-theme="dark"\]/g, ':host([data-theme="dark"])')
    .replace(/:root/g, ":host");
}

/**
 * Palette neutre du panneau (retour d'Ibrahim : « comme Bleam ») : gris zinc, police système, coins 6-8 px, bordures
 * fines, aucune ombre colorée. La couleur de Selio (rôle --accent de la charte) reste l'accent.
 */
export const PANEL_PALETTE = `
:host {
  --p-bg: #ffffff; --p-fg: #09090b; --p-muted: #f4f4f5; --p-muted-fg: #71717a; --p-border: #e4e4e7; --p-hover: #f4f4f5;
  --p-danger: #dc2626; --p-success: #059669; --p-warning: #b45309;
  --p-shadow: 0 8px 32px rgba(0,0,0,.12); --p-shadow-sm: 0 1px 4px rgba(0,0,0,.08);
  --p-scrim: rgba(0,0,0,.45); --p-pill: #ffffff; --p-pill-shadow: 0 2px 12px rgba(0,0,0,.18);
  --p-ring: color-mix(in srgb, var(--accent) 18%, transparent);
}
@media (prefers-color-scheme: dark) { :host { --p-bg: #09090b; --p-fg: #fafafa; --p-muted: #18181b; --p-muted-fg: #a1a1aa; --p-border: #27272a; --p-hover: #18181b; --p-danger: #f87171; --p-success: #34d399; --p-warning: #fbbf24; --p-shadow: 0 8px 32px rgba(0,0,0,.5); } }
`;

/** Règles du panneau : rôles seulement (`var(--…)`). */
export const PANEL_RULES = `
:host { all: initial; }
/* « hidden » l'emporte toujours : sans cette règle, un élément en grid ou flex (fond des fenêtres) resterait affiché et
   recouvrirait toute la page Vinted. */
[hidden] { display: none !important; }
* { box-sizing: border-box; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; }
.wrap { position: fixed; inset: 0; z-index: 2147483000; display: grid; place-items: center; padding: 16px; background: var(--p-scrim); backdrop-filter: blur(3px); -webkit-backdrop-filter: blur(3px); color: var(--p-fg); font-size: 14px; line-height: 1.45; }
.card { width: min(776px, 100%); max-height: min(624px, calc(100vh - 32px)); display: flex; flex-direction: column; background: var(--p-bg); border: 1px solid var(--p-border); border-radius: 12px; box-shadow: var(--p-shadow); overflow: hidden; }
.head { display: flex; align-items: center; justify-content: space-between; gap: 8px; height: 60px; padding: 0 16px 0 20px; border-bottom: 1px solid var(--p-border); background: var(--p-bg); flex: none; }
.brand { display: inline-flex; align-items: center; gap: 8px; }
.title { font-size: 16px; font-weight: 600; letter-spacing: -.01em; }
.mark { display: inline-flex; flex: none; }
.mark img { height: 22px; width: auto; display: block; }
.mark.auto .mark-white { display: none; }
@media (prefers-color-scheme: dark) { .mark.auto .mark-white { display: block; } .mark.auto .mark-ink { display: none; } }
.badge { font-size: 11px; font-weight: 500; color: var(--p-muted-fg); background: var(--p-muted); border: 1px solid var(--p-border); border-radius: 4px; padding: 1px 6px; white-space: nowrap; }
.badge.accent { color: var(--accent); background: color-mix(in srgb, var(--accent) 8%, transparent); border-color: color-mix(in srgb, var(--accent) 25%, transparent); }
.body { padding: 12px 16px 16px; font-size: 14px; overflow: auto; flex: 1; display: grid; gap: 10px; align-content: start; }
.body > p.msg:first-child { margin: 0; }
.row { display: flex; justify-content: space-between; align-items: center; gap: 8px; padding: 6px 0; border-bottom: 1px solid var(--p-border); font-size: 13px; }
.row:last-child { border-bottom: 0; }
.row span:first-child { color: var(--p-muted-fg); }
.num { font-variant-numeric: tabular-nums; font-weight: 500; }
.btn { appearance: none; display: inline-flex; align-items: center; justify-content: center; gap: 6px; border: 1px solid var(--p-border); background: var(--p-bg); color: var(--p-fg); border-radius: 6px; height: 32px; padding: 0 12px; font-size: 13px; font-weight: 500; cursor: pointer; transition: background .12s, border-color .12s; }
.btn:hover { background: var(--p-hover); }
.btn.primary, .btn.accent { background: var(--accent); color: var(--on-accent); border-color: var(--accent); }
.btn.primary:hover, .btn.accent:hover { background: var(--accent-hover); border-color: var(--accent-hover); }
.btn:disabled { opacity: .5; cursor: not-allowed; }
.btn:focus-visible, .toggle:focus-visible, input:focus-visible, select:focus-visible, .ibtn:focus-visible, .acc:focus-visible { outline: none; border-color: var(--accent); box-shadow: 0 0 0 3px var(--p-ring); }
.actions { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 10px; }
.actions .btn.primary { flex: 1 1 auto; }
.msg { margin: 8px 0 0; font-size: 12px; color: var(--p-muted-fg); }
.msg.err { color: var(--p-danger); }
.msg.ok { color: var(--p-success); }
.msg.warn { color: var(--p-warning); }
.draft { margin-top: 8px; border: 1px solid var(--p-border); background: var(--p-muted); border-radius: 6px; padding: 8px 10px; white-space: pre-wrap; font-size: 12.5px; }
/* Pastille au bord droit, à mi-hauteur : petite languette plate, le point dit si le compte est relié. */
.toggle { position: fixed; right: 14px; top: 50%; transform: translateY(-50%); z-index: 2147483000; display: grid; place-items: center; width: 56px; height: 56px; padding: 0; border-radius: 999px; background: var(--p-pill); color: var(--p-fg); border: 0; cursor: pointer; box-shadow: var(--p-pill-shadow); }
.toggle:hover { background: var(--p-hover); }
.toggle .mark img { height: 28px; }
.toggle .mark .mark-white { display: none !important; }
.toggle .mark .mark-ink { display: block !important; }
.toggle .dot { position: absolute; top: 2px; right: 2px; width: 12px; height: 12px; border-radius: 999px; background: var(--p-danger); border: 2px solid var(--p-pill); }
.toggle .dot.on { background: var(--p-success); }
/* Bouton « Bordereaux » en bas à droite de la page des commandes (comme Bleam). */
.fbtn { position: fixed; right: 20px; bottom: 20px; z-index: 2147483000; display: inline-flex; align-items: center; gap: 8px; height: 44px; padding: 0 18px; border-radius: 6px; border: 0; background: var(--accent); color: var(--on-accent); font-size: 15px; font-weight: 600; cursor: pointer; }
.fbtn:hover { background: var(--accent-hover); }
.fbtn svg { width: 18px; height: 18px; }
input { height: 32px; border: 1px solid var(--p-border); border-radius: 6px; padding: 0 8px; font-size: 13px; width: 110px; background: var(--p-bg); color: var(--p-fg); }
input[type="checkbox"] { width: 14px; height: 14px; margin: 0; accent-color: var(--accent); }
label { display: flex; align-items: center; gap: 8px; margin-top: 8px; color: var(--p-fg); font-size: 13px; }
ul { margin: 6px 0 0; padding-left: 16px; color: var(--p-muted-fg); font-size: 12px; }
p { margin: 0 0 6px; }
.cmp { margin-top: 12px; border: 1px solid var(--p-border); border-radius: 8px; overflow: hidden; }
.cmp-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 8px 10px; border-bottom: 1px solid var(--p-border); background: var(--p-muted); }
.cmp-title { font-size: 13px; font-weight: 600; }
.cmp-body { padding: 8px 10px; }
.strip { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); border: 1px solid var(--p-border); border-radius: 6px; margin-bottom: 8px; }
.strip > div { padding: 6px 8px; display: flex; flex-direction: column; gap: 2px; }
.strip > div + div { border-left: 1px solid var(--p-border); }
.strip .k { font-size: 11px; color: var(--p-muted-fg); }
.strip .v { font-variant-numeric: tabular-nums; font-weight: 600; }
.strip .mid .v { color: var(--accent); }
.meta { margin-top: 6px; font-size: 12px; color: var(--p-muted-fg); }
/* Chaque partie est une carte bordée, titre en tête (comme les blocs de la bulle Bleam). */
.sec { margin: 0; padding: 14px 16px; border: 1px solid var(--p-border); border-radius: 12px; background: var(--p-bg); }
.sec .title { display: block; margin-bottom: 8px; font-size: 15px; font-weight: 600; color: var(--p-fg); }
.iconbar { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; }
.ibtn { appearance: none; display: inline-flex; align-items: center; justify-content: center; width: 32px; height: 32px; border: 1px solid var(--p-border); border-radius: 6px; background: var(--p-bg); color: var(--p-fg); cursor: pointer; transition: background .12s, color .12s; }
.ibtn svg { width: 16px; height: 16px; stroke-width: 2; }
.ibtn:hover { background: var(--p-hover); color: var(--accent); }
.ibtn.sm { width: 32px; height: 32px; border-color: transparent; background: transparent; color: var(--p-muted-fg); }
.ibtn.sm:hover { background: var(--p-hover); color: var(--p-fg); }
.card-info { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin-top: 6px; font-size: 12px; color: var(--p-muted-fg); }
.tools { font-size: 12px; color: var(--p-fg); }
select { height: 32px; border: 1px solid var(--p-border); border-radius: 6px; padding: 0 6px; font-size: 13px; background: var(--p-bg); color: var(--p-fg); }
input[type="datetime-local"] { width: auto; }
.acc-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(96px, 1fr)); gap: 6px; margin: 4px 0 10px; }
.acc { appearance: none; display: flex; flex-direction: column; align-items: center; gap: 4px; padding: 10px 6px; border-radius: 8px; border: 1px solid var(--p-border); background: var(--p-bg); color: var(--p-fg); cursor: pointer; font: inherit; transition: background .12s, border-color .12s; min-width: 0; }
.acc:hover { background: var(--p-hover); }
.acc.on { border-color: var(--accent); background: color-mix(in srgb, var(--accent) 6%, transparent); }
.acc-i { width: 28px; height: 28px; border-radius: 6px; display: grid; place-content: center; background: var(--p-muted); color: var(--p-fg); font-weight: 600; font-size: 13px; border: 1px solid var(--p-border); }
.acc.on .acc-i { background: var(--accent); color: var(--on-accent); border-color: var(--accent); }
.acc-n { font-size: 12px; font-weight: 600; max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.acc-h { font-size: 11px; color: var(--p-muted-fg); max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.rows { display: grid; margin-top: 6px; }
.rows .row { justify-content: flex-start; margin: 0; }
.rows .row .num { margin-left: auto; font-size: 11px; color: var(--p-muted-fg); }
@media (prefers-reduced-motion: reduce) { * { transition: none !important; } }
`;

export const PANEL_CSS = `${scopeTokens(tokensCss)}\n${PANEL_PALETTE}\n${PANEL_RULES}
/* Voyants des automatisations (bulle). */
.autohead { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.autohead .title { margin: 0; }
.lights { display: grid; margin-top: 6px; }
.light { display: flex; align-items: center; gap: 10px; padding: 8px 0; border-bottom: 1px solid var(--p-border); }
.light:last-child { border-bottom: 0; }
.led { width: 10px; height: 10px; border-radius: 999px; flex: none; background: var(--p-danger); }
.led.good { background: var(--p-success); }
.lt { flex: 1; min-width: 0; font-weight: 600; }
.ld { display: block; font-weight: 400; font-size: 12px; color: var(--p-muted-fg); }
.sync { display: inline-flex; align-items: center; gap: 6px; }
.sync svg { width: 14px; height: 14px; }
.sync.turn svg { animation: turn 1s linear infinite; }
@keyframes turn { to { transform: rotate(360deg); } }
/* Carte de l'onglet de travail : posée au centre, sans fond ni flou, la page reste lisible autour. */
.rtab { position: fixed; left: 50%; top: 50%; transform: translate(-50%, -50%); z-index: 2147483001; width: min(520px, calc(100vw - 32px)); padding: 28px 24px 24px; display: grid; justify-items: center; gap: 10px; text-align: center; background: var(--p-bg); color: var(--p-fg); border: 1px solid var(--p-border); border-radius: 16px; box-shadow: var(--p-shadow); font-size: 14px; line-height: 1.45; }
.rtab .mark img { height: 40px; }
.rtab h2 { margin: 4px 0 0; font-size: 18px; font-weight: 600; }
.rtab p { margin: 0; color: var(--p-muted-fg); }
.rtab .tip { color: var(--p-fg); font-weight: 500; }
.rtab .chips { display: flex; flex-wrap: wrap; justify-content: center; gap: 6px; margin: 4px 0; }
.rtab .chip { display: inline-flex; align-items: center; gap: 6px; padding: 4px 12px; border-radius: 999px; border: 1px solid var(--p-border); background: var(--p-muted); color: var(--p-muted-fg); font-size: 12px; font-weight: 500; }
.rtab .chip::before { content: ""; width: 8px; height: 8px; border-radius: 999px; background: var(--p-danger); }
.rtab .chip.good::before { background: var(--p-success); }
.rtab .chip { color: var(--p-fg); }
.rtab .bar { width: 100%; height: 6px; border-radius: 999px; background: var(--p-muted); overflow: hidden; }
.rtab .bar span { display: block; height: 100%; width: 0; background: var(--accent); transition: width .6s ease; }
.rtab .btn { height: 40px; padding: 0 20px; font-size: 14px; }
.rtab .less { appearance: none; border: 0; background: none; color: var(--p-muted-fg); font-size: 12px; text-decoration: underline; cursor: pointer; }
`;
