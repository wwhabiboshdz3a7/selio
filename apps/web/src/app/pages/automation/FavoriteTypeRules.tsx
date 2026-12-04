import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Plus, Trash2 } from "lucide-react";
import { STOCK_ARTICLE_TYPE_LABELS, VINTED_OFFER_MAX_DISCOUNT_RATE, stockRuleLabel, type FavoriteTypeRule, type StockArticleType, type StockAudience } from "@selio/contracts";
import { articleTypeOf, audienceOf, favoriteMessagePreset } from "@selio/domain";
import { Button, IconButton, Select, Switch } from "@selio/ui";
import { useClient } from "../../../lib/data/provider";
import { PercentInput, TemplateField, pct } from "./shared";

/**
 * Messages aux favoris par type d'article : seulement les types de VOTRE dressing (homme et femme séparés). Pour
 * chaque type : écrire ou non, une remise et un message propres ; vide = réglage général.
 */
export function FavoriteTypeRules({ rules, onChange, generalRate, editable }: { rules: FavoriteTypeRule[]; onChange: (rules: FavoriteTypeRule[]) => void; generalRate: number; editable: boolean }) {
  const client = useClient();
  const items = useQuery({ queryKey: ["items", { favoriteTypes: true }], queryFn: () => client.listItems({ pageSize: 200 }) });
  const key = (t: StockArticleType, a: StockAudience | null) => `${t}:${a ?? ""}`;
  // Types présents dans le dressing (articles non archivés), dans l'ordre alphabétique de leur libellé.
  const choices = useMemo(() => {
    const seen = new Map<string, { type: StockArticleType; audience: StockAudience | null }>();
    for (const i of items.data?.items ?? []) {
      if (i.status === "archived") continue;
      const type = articleTypeOf(i);
      const audience = audienceOf(i);
      seen.set(key(type, audience), { type, audience });
    }
    return [...seen.values()].sort((a, b) => stockRuleLabel(a.type, a.audience).localeCompare(stockRuleLabel(b.type, b.audience), "fr"));
  }, [items.data]);
  const free = choices.filter((c) => !rules.some((r) => key(r.type, r.audience) === key(c.type, c.audience)));
  const [pick, setPick] = useState("");
  const update = (i: number, p: Partial<FavoriteTypeRule>) => onChange(rules.map((r, j) => (j === i ? { ...r, ...p } : r)));
  const add = () => {
    const c = free.find((x) => key(x.type, x.audience) === pick) ?? free[0];
    if (!c) return;
    onChange([...rules, { type: c.type, audience: c.audience, enabled: true, offerRate: null, message: null }]);
    setPick("");
  };

  return (
    <div className="flex flex-col gap-4" data-testid="favorite-type-rules">
      {rules.length === 0 ? <p className="text-sm text-text-muted">Aucune règle : tous vos articles suivent le réglage général.</p> : null}
      {rules.map((r, i) => (
        <div key={key(r.type, r.audience)} className="rounded-lg border border-border p-4" data-testid="favorite-type-rule">
          <div className="flex items-start gap-3">
            <Switch className="min-w-0 flex-1" label={stockRuleLabel(r.type, r.audience)} description={r.enabled ? "Selio écrit aux favoris de ce type." : "Aucun message aux favoris pour ce type."} checked={r.enabled} onChange={(v) => update(i, { enabled: v })} disabled={!editable} onLabel="Écrire" offLabel="Non" />
            {editable ? <IconButton label={`Retirer la règle ${stockRuleLabel(r.type, r.audience)}`} variant="ghost" onClick={() => onChange(rules.filter((_, j) => j !== i))}><Trash2 /></IconButton> : null}
          </div>
          {r.enabled ? (
            <div className="mt-3 flex flex-col gap-3">
              <div className="flex flex-wrap items-center gap-2 text-base text-text">
                Remise :
                <PercentInput label={`Remise pour ${stockRuleLabel(r.type, r.audience)} (%)`} value={Math.min(r.offerRate ?? generalRate, VINTED_OFFER_MAX_DISCOUNT_RATE)} min={0} max={Math.round(VINTED_OFFER_MAX_DISCOUNT_RATE * 100)} disabled={!editable} onChange={(v) => update(i, { offerRate: Math.min(v, VINTED_OFFER_MAX_DISCOUNT_RATE) })} />
                {r.offerRate === null ? <span className="text-sm text-text-muted">(réglage général, {pct(generalRate)})</span> : editable ? <Button size="sm" variant="ghost" onClick={() => update(i, { offerRate: null })}>Reprendre le réglage général</Button> : null}
              </div>
              {r.message === null ? (
                editable ? <div><Button size="sm" variant="secondary" onClick={() => update(i, { message: favoriteMessagePreset(r.type) })}>Prendre la réponse type « {STOCK_ARTICLE_TYPE_LABELS[r.type]} »</Button> <span className="text-sm text-text-muted">Sinon : le message général.</span></div> : <p className="text-sm text-text-muted">Message général.</p>
              ) : (
                <div>
                  <TemplateField label={`Message pour ${stockRuleLabel(r.type, r.audience)}`} value={r.message} onChange={(v) => update(i, { message: v || null })} disabled={!editable} />
                  {editable ? <Button size="sm" variant="ghost" onClick={() => update(i, { message: null })}>Reprendre le message général</Button> : null}
                </div>
              )}
            </div>
          ) : null}
        </div>
      ))}
      {editable ? (
        free.length === 0 ? (
          <p className="text-sm text-text-muted">{choices.length === 0 ? "Votre dressing est vide : ajoutez des articles pour régler les favoris par type." : "Tous les types de votre dressing ont une règle."}</p>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            <Select aria-label="Type d'article de votre dressing" value={pick || key(free[0]!.type, free[0]!.audience)} onChange={(e) => setPick(e.target.value)} className="w-auto">
              {free.map((c) => <option key={key(c.type, c.audience)} value={key(c.type, c.audience)}>{stockRuleLabel(c.type, c.audience)}</option>)}
            </Select>
            <Button size="sm" variant="secondary" icon={<Plus />} onClick={add} data-testid="favorite-type-add">Ajouter une règle</Button>
          </div>
        )
      ) : null}
    </div>
  );
}
