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

/** Règles du panneau : rôles seulement (`var(--…)`). */
export const PANEL_RULES = `
:host { all: initial; }
* { box-sizing: border-box; font-family: var(--font-sans); }
.wrap { position: fixed; right: 18px; bottom: 18px; z-index: 2147483000; width: 360px; max-width: calc(100vw - 32px); color: var(--text); animation: rise .22s ease-out; }
@keyframes rise { from { opacity: 0; transform: translateY(8px) scale(.98); } to { opacity: 1; transform: none; } }
.card { background: var(--surface); border: 1px solid var(--border); border-radius: 18px; box-shadow: var(--shadow-lg); overflow: hidden; }
.head { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 12px 14px; border-bottom: 1px solid var(--border); background: linear-gradient(135deg, var(--accent-soft), var(--surface)); }
.title { font-size: var(--text-sm); font-weight: var(--weight-semibold); }
.badge { font-size: 11px; font-weight: var(--weight-medium); color: var(--text-muted); background: var(--surface-muted); border-radius: var(--radius-sm); padding: 2px 6px; white-space: nowrap; }
.badge.accent { color: var(--accent); background: var(--accent-soft); }
.body { padding: 14px; font-size: var(--text-sm); line-height: 1.45; max-height: 62vh; overflow: auto; }
.row { display: flex; justify-content: space-between; gap: 8px; padding: 4px 0; border-bottom: 1px solid var(--border); }
.row span:first-child { color: var(--text-muted); }
.num { font-variant-numeric: tabular-nums; font-weight: var(--weight-medium); }
.btn { appearance: none; border: 1px solid var(--border); background: var(--surface); color: var(--text); border-radius: 10px; height: 34px; padding: 0 14px; font-size: var(--text-sm); font-weight: var(--weight-semibold); cursor: pointer; transition: background .15s, transform .1s, box-shadow .15s; }
.btn.icon { width: 34px; padding: 0; display: inline-flex; align-items: center; justify-content: center; }
.btn:active:not(:disabled) { transform: scale(.98); }
.btn:hover { background: var(--surface-muted); }
.btn.primary { background: var(--accent); color: var(--on-accent); border-color: var(--accent); box-shadow: 0 4px 12px color-mix(in srgb, var(--accent) 25%, transparent); }
.btn.primary:hover { background: var(--accent-hover); }
.btn.accent { background: var(--accent); color: var(--on-accent); border-color: var(--accent); }
.btn.accent:hover { background: var(--accent-hover); }
.btn:disabled { opacity: .5; cursor: not-allowed; }
.btn:focus-visible, .toggle:focus-visible, input:focus-visible { outline: none; box-shadow: var(--focus-ring); }
.actions { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 10px; }
.msg { margin: 8px 0 0; font-size: var(--text-xs); color: var(--text-muted); }
.msg.err { color: var(--danger); }
.msg.ok { color: var(--success); }
.msg.warn { color: var(--warning); }
.draft { margin-top: 8px; border: 1px dashed var(--border-strong); border-radius: var(--radius-md); padding: 8px; white-space: pre-wrap; }
.toggle { position: fixed; right: 18px; bottom: 18px; z-index: 2147483000; display: inline-flex; align-items: center; gap: 10px; height: 48px; padding: 0 18px 0 6px; border-radius: 999px; background: var(--accent); color: var(--on-accent); border: 0; font-size: var(--text-sm); font-weight: var(--weight-semibold); letter-spacing: .01em; cursor: pointer; box-shadow: 0 10px 24px color-mix(in srgb, var(--accent) 35%, transparent); transition: transform .15s, box-shadow .15s; }
.toggle .logo { position: relative; display: inline-flex; align-items: center; justify-content: center; width: 36px; height: 36px; border-radius: 999px; background: color-mix(in srgb, var(--on-accent) 14%, transparent); }
.toggle .logo img { height: 22px; width: auto; display: block; }
.toggle .dot { position: absolute; right: -1px; top: -1px; width: 12px; height: 12px; border-radius: 999px; background: var(--danger); box-shadow: 0 0 0 2px var(--accent); transition: background .2s; }
.toggle .dot.on { background: var(--success); }
.toggle:hover { transform: translateY(-2px); box-shadow: 0 14px 30px color-mix(in srgb, var(--accent) 40%, transparent); }
.toggle .tip { position: absolute; right: 0; bottom: calc(100% + 10px); width: max-content; max-width: 260px; padding: 8px 10px; border-radius: 10px; background: var(--text); color: var(--surface); font-size: var(--text-xs); font-weight: var(--weight-medium); line-height: 1.35; text-align: left; box-shadow: var(--shadow-lg); opacity: 0; transform: translateY(4px); pointer-events: none; transition: opacity .15s, transform .15s; }
.toggle:hover .tip, .toggle:focus-visible .tip { opacity: 1; transform: none; }
.head .brand { display: inline-flex; align-items: center; gap: 8px; }
.head .brand .mk { display: inline-flex; align-items: center; justify-content: center; width: 26px; height: 26px; border-radius: 8px; background: var(--accent); }
.head .brand .mk img { height: 15px; width: auto; }
input { height: 34px; border: 1px solid var(--border-strong); border-radius: 10px; padding: 0 8px; font-size: var(--text-sm); width: 110px; background: var(--surface); color: var(--text); }
label { display: flex; align-items: center; gap: 6px; margin-top: 8px; color: var(--text-muted); font-size: var(--text-xs); }
ul { margin: 6px 0 0; padding-left: 16px; color: var(--text-muted); font-size: var(--text-xs); }
p { margin: 0 0 6px; }
.cmp { margin-top: 12px; border: 1px solid var(--border); border-radius: var(--radius-md); overflow: hidden; }
.cmp-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 8px 10px; border-bottom: 1px solid var(--border); background: var(--surface-muted); }
.cmp-title { font-size: var(--text-sm); font-weight: var(--weight-semibold); }
.cmp-body { padding: 8px 10px; }
.strip { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); border: 1px solid var(--border); border-radius: var(--radius-md); margin-bottom: 8px; }
.strip > div { padding: 6px 8px; display: flex; flex-direction: column; gap: 2px; }
.strip > div + div { border-left: 1px solid var(--border); }
.strip .k { font-size: 11px; color: var(--text-muted); }
.strip .v { font-variant-numeric: tabular-nums; font-weight: var(--weight-semibold); }
.strip .mid .v { color: var(--accent); }
.meta { margin-top: 6px; font-size: var(--text-xs); color: var(--text-muted); }
.sec { margin-top: 12px; padding-top: 12px; border-top: 1px solid var(--border); }
.sec:first-child { margin-top: 0; padding-top: 0; border-top: 0; }
.sec .title { display: block; margin-bottom: 4px; }
.iconbar { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 8px; }
.ibtn { appearance: none; display: inline-flex; align-items: center; justify-content: center; width: 40px; height: 40px; border: 1px solid var(--border); border-radius: 12px; background: var(--surface-muted); color: var(--text); cursor: pointer; transition: background .15s, color .15s, transform .15s; }
.ibtn svg { width: 18px; height: 18px; }
.ibtn:hover { transform: translateY(-1px); }
.ibtn:hover { background: var(--surface-muted); color: var(--accent); }
.ibtn:focus-visible, select:focus-visible { outline: none; box-shadow: var(--focus-ring); }
.card-info { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin-top: 6px; font-size: var(--text-xs); color: var(--text-muted); }
.tools { font-size: var(--text-xs); color: var(--text); }
select { height: 32px; border: 1px solid var(--border-strong); border-radius: var(--radius-md); padding: 0 6px; font-size: var(--text-sm); background: var(--surface); color: var(--text); }
input[type="datetime-local"] { width: auto; }
@media (prefers-reduced-motion: reduce) { * { transition: none !important; animation: none !important; } }
`;

export const PANEL_CSS = `${scopeTokens(tokensCss)}\n${PANEL_RULES}`;
