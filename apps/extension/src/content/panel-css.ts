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
  --p-ring: color-mix(in srgb, var(--accent) 18%, transparent);
}
@media (prefers-color-scheme: dark) { :host { --p-bg: #09090b; --p-fg: #fafafa; --p-muted: #18181b; --p-muted-fg: #a1a1aa; --p-border: #27272a; --p-hover: #18181b; --p-danger: #f87171; --p-success: #34d399; --p-warning: #fbbf24; --p-shadow: 0 8px 32px rgba(0,0,0,.5); } }
`;

/** Règles du panneau : rôles seulement (`var(--…)`). */
export const PANEL_RULES = `
:host { all: initial; }
* { box-sizing: border-box; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; }
.wrap { position: fixed; right: 16px; top: 16px; bottom: 16px; margin: auto 0; height: fit-content; max-height: calc(100vh - 32px); overflow: auto; z-index: 2147483000; width: 340px; max-width: calc(100vw - 32px); color: var(--p-fg); font-size: 13px; line-height: 1.45; }
.card { background: var(--p-bg); border: 1px solid var(--p-border); border-radius: 8px; box-shadow: var(--p-shadow); overflow: hidden; }
.head { display: flex; align-items: center; justify-content: space-between; gap: 8px; height: 44px; padding: 0 8px 0 12px; border-bottom: 1px solid var(--p-border); background: var(--p-bg); }
.brand { display: inline-flex; align-items: center; gap: 8px; }
.title { font-size: 13px; font-weight: 600; letter-spacing: -.01em; }
.mark { display: inline-flex; flex: none; }
.mark img { height: 16px; width: auto; display: block; }
.mark.auto .mark-white { display: none; }
@media (prefers-color-scheme: dark) { .mark.auto .mark-white { display: block; } .mark.auto .mark-ink { display: none; } }
.badge { font-size: 11px; font-weight: 500; color: var(--p-muted-fg); background: var(--p-muted); border: 1px solid var(--p-border); border-radius: 4px; padding: 1px 6px; white-space: nowrap; }
.badge.accent { color: var(--accent); background: color-mix(in srgb, var(--accent) 8%, transparent); border-color: color-mix(in srgb, var(--accent) 25%, transparent); }
.body { padding: 12px; font-size: 13px; max-height: 64vh; overflow: auto; }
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
.toggle { position: fixed; right: 0; top: 50%; transform: translateY(-50%); z-index: 2147483000; display: inline-flex; align-items: center; gap: 6px; height: 36px; padding: 0 10px 0 10px; border-radius: 8px 0 0 8px; background: var(--p-bg); color: var(--p-fg); border: 1px solid var(--p-border); border-right: 0; font-size: 12px; font-weight: 600; cursor: pointer; box-shadow: var(--p-shadow-sm); }
.toggle:hover { background: var(--p-hover); }
.toggle .mark img { height: 16px; }
.toggle .dot { width: 8px; height: 8px; border-radius: 999px; background: var(--p-danger); flex: none; }
.toggle .dot.on { background: var(--p-success); }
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
.sec { margin-top: 12px; padding-top: 12px; border-top: 1px solid var(--p-border); }
.sec:first-child { margin-top: 0; padding-top: 0; border-top: 0; }
.sec .title { display: block; margin-bottom: 6px; font-size: 12px; font-weight: 600; color: var(--p-muted-fg); text-transform: uppercase; letter-spacing: .04em; }
.iconbar { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; }
.ibtn { appearance: none; display: inline-flex; align-items: center; justify-content: center; width: 32px; height: 32px; border: 1px solid var(--p-border); border-radius: 6px; background: var(--p-bg); color: var(--p-fg); cursor: pointer; transition: background .12s, color .12s; }
.ibtn svg { width: 16px; height: 16px; stroke-width: 2; }
.ibtn:hover { background: var(--p-hover); color: var(--accent); }
.ibtn.sm { width: 28px; height: 28px; border-color: transparent; background: transparent; color: var(--p-muted-fg); }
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

export const PANEL_CSS = `${scopeTokens(tokensCss)}\n${PANEL_PALETTE}\n${PANEL_RULES}/* Bannière des onglets de la fenêtre réservée à Selio. */
.sbanner { position: fixed; left: 0; right: 0; top: 0; z-index: 2147483001; display: flex; align-items: center; gap: 12px; height: 32px; padding: 0 16px; background: var(--accent); color: var(--on-accent); font: 500 12px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; pointer-events: none; }
.sbanner .bar { flex: 0 0 160px; height: 6px; border-radius: 999px; background: color-mix(in srgb, var(--on-accent) 30%, transparent); overflow: hidden; }
.sbanner .bar span { display: block; height: 100%; width: 0; background: var(--on-accent); transition: width .6s ease; }
`;
