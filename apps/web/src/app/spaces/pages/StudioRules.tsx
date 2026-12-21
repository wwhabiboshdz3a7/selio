import { useEffect, useState } from "react";
import { Plus, Sparkles, Trash2 } from "lucide-react";
import { STOCK_ARTICLE_TYPES, STOCK_ARTICLE_TYPE_LABELS, STUDIO_COVER_ROLES, STUDIO_COVER_STYLES, STUDIO_COVER_STYLE_LABELS, type StockArticleType, type StudioPhotoRule } from "@selio/contracts";
import { can } from "@selio/domain";
import { Button, Card, EmptyState, IconButton, PageHeader, Select } from "@selio/ui";
import { useClient, useRequiredSession } from "../../../lib/data/provider";
import { useAppMutation } from "../../components/hooks";
import type { LearnedStudioRules } from "../../../lib/data/types";

const COVER_ROLE_LABELS: Record<StudioPhotoRule["coverRole"], string> = { front: "La face", back: "Le dos", detail: "Un détail (logo, motif)" };

/** Règles proposées : ce que font souvent les revendeurs qui vendent bien (à adapter). */
const SUGGESTED: StudioPhotoRule[] = [
  { type: "jean", coverRole: "front", coverStyle: "folded" },
  { type: "pull", coverRole: "front", coverStyle: "folded" },
  { type: "tshirt", coverRole: "front", coverStyle: "flat" },
  { type: "veste", coverRole: "front", coverStyle: "hanger" },
  { type: "robe", coverRole: "front", coverStyle: "worn" },
  { type: "chaussures", coverRole: "detail", coverStyle: "any" },
];

/**
 * Selio Studio › Règles de classement (retour d'Ibrahim §8) : pour chaque type d'article, quelle photo en couverture
 * et quel style (pliée, à plat, portée, sur cintre). La couverture est appliquée toute seule à l'ordre des photos de
 * chaque annonce (pas à pas et grand lot) ; le style sert de consigne de prise de vue.
 */
export default function StudioRules() {
  const client = useClient();
  const session = useRequiredSession();
  const editable = can(session.role, "org.update");
  const saved = session.org.settings.studio.photoRules;
  const [rules, setRules] = useState<StudioPhotoRule[]>(saved);
  useEffect(() => { setRules(saved); }, [saved]);
  const dirty = JSON.stringify(rules) !== JSON.stringify(saved);
  const save = useAppMutation(() => client.updateOrg({ settings: { studio: { ...session.org.settings.studio, photoRules: rules } } }), { invalidate: ["session"], success: "Règles de classement enregistrées" });
  const free = STOCK_ARTICLE_TYPES.filter((t) => !rules.some((r) => r.type === t));
  const set = (i: number, patch: Partial<StudioPhotoRule>) => setRules(rules.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const suggestions = SUGGESTED.filter((x) => !rules.some((r) => r.type === x.type));
  const [learned, setLearned] = useState<LearnedStudioRules | null>(null);
  const learn = useAppMutation(() => client.learnStudioRules(), { onSuccess: (r) => setLearned(r) });
  /** Règles apprises : elles remplacent celles du même type, les autres règles restent. */
  const applyLearned = () => {
    if (!learned) return;
    const next = [...rules.filter((r) => !learned.rules.some((l) => l.type === r.type)), ...learned.rules.map(({ type, coverRole, coverStyle }) => ({ type, coverRole, coverStyle }))];
    setRules(next);
    setLearned(null);
  };

  return (
    <>
      <PageHeader eyebrow="Selio Studio" title="Règles de classement" description="Comment vous voulez vos photos, par type d'article : la photo de couverture et son style. Selio range les photos de chaque annonce selon ces règles, même pour un lot de 400 photos." />
      <Card className="mb-5" data-testid="studio-rules-explain">
        <p className="text-sm text-text-muted">Sur Vinted, la <strong className="text-text">photo de couverture</strong> fait cliquer ou non. Beaucoup de revendeurs choisissent par exemple : jean et pull <strong className="text-text">pliés</strong>, t-shirt <strong className="text-text">à plat</strong>, robe <strong className="text-text">portée</strong>. Réglez-le une fois ici : pour chaque annonce, Selio met en premier la photo choisie (face, dos ou détail). Le style vous rappelle comment prendre la photo de couverture.</p>
      </Card>
      {editable ? (
        <Card className="mb-5" data-testid="studio-learn">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0 flex-1">
              <h2 className="text-md font-semibold text-text">Apprendre de mon dressing Vinted</h2>
              <p className="mt-0.5 text-sm text-text-muted">Selio regarde les photos de couverture de vos annonces (celles enregistrées depuis votre dressing) et vous propose les mêmes règles : Studio rangera vos nouvelles photos comme vous le faites déjà.</p>
            </div>
            <Button icon={<Sparkles />} onClick={() => learn.mutate(undefined)} loading={learn.isPending}>Apprendre de mon dressing</Button>
          </div>
          {learned ? (
            learned.rules.length === 0 ? (
              <p className="mt-3 text-sm text-text-muted">Pas assez d'annonces avec photos pour apprendre (2 par type d'article au moins). Ouvrez votre dressing Vinted avec l'extension pour l'enregistrer dans Selio, puis réessayez.</p>
            ) : (
              <div className="mt-4 flex flex-col gap-3">
                <p className="text-sm text-text">{learned.analyzed} couverture(s) lue(s). Voici comment vous présentez vos articles :</p>
                <ul className="flex flex-col gap-3" aria-label="Règles apprises">
                  {learned.rules.map((r) => (
                    <li key={r.type} className="flex flex-wrap items-center gap-3 rounded-md border border-border p-3">
                      <div className="flex gap-1.5">{r.examples.slice(0, 3).map((u) => <img key={u} src={u} alt={`Couverture d'exemple : ${r.label}`} className="size-16 rounded-md object-cover" loading="lazy" referrerPolicy="no-referrer" />)}</div>
                      <p className="min-w-0 flex-1 text-sm text-text"><strong>{r.label}</strong> : {COVER_ROLE_LABELS[r.coverRole].toLowerCase()} en couverture, {STUDIO_COVER_STYLE_LABELS[r.coverStyle].toLowerCase()}</p>
                    </li>
                  ))}
                </ul>
                <div className="flex gap-2"><Button onClick={applyLearned}>Utiliser ces règles</Button><Button variant="ghost" onClick={() => setLearned(null)}>Ignorer</Button></div>
              </div>
            )
          ) : null}
        </Card>
      ) : null}
      <CoverExamples />
      {rules.length === 0 ? <EmptyState title="Aucune règle pour l'instant" description="Sans règle, la face passe en couverture, puis le dos, les détails et l'étiquette." /> : (
        <ul className="flex flex-col gap-3" aria-label="Règles de classement">
          {rules.map((r, i) => (
            <li key={r.type} className="card flex flex-wrap items-end gap-3 p-4" data-testid="studio-rule">
              <label className="flex min-w-40 flex-col gap-1 text-sm font-medium text-text">Type d'article
                <Select value={r.type} disabled={!editable} onChange={(e) => set(i, { type: e.target.value as StockArticleType })}>
                  {[r.type, ...free].map((t) => <option key={t} value={t}>{STOCK_ARTICLE_TYPE_LABELS[t]}</option>)}
                </Select>
              </label>
              <label className="flex min-w-48 flex-col gap-1 text-sm font-medium text-text">Photo de couverture
                <Select value={r.coverRole} disabled={!editable} onChange={(e) => set(i, { coverRole: e.target.value as StudioPhotoRule["coverRole"] })}>
                  {STUDIO_COVER_ROLES.map((c) => <option key={c} value={c}>{COVER_ROLE_LABELS[c]}</option>)}
                </Select>
              </label>
              <label className="flex min-w-40 flex-col gap-1 text-sm font-medium text-text">Style de la couverture
                <Select value={r.coverStyle} disabled={!editable} onChange={(e) => set(i, { coverStyle: e.target.value as StudioPhotoRule["coverStyle"] })}>
                  {STUDIO_COVER_STYLES.map((c) => <option key={c} value={c}>{STUDIO_COVER_STYLE_LABELS[c]}</option>)}
                </Select>
              </label>
              {editable ? <IconButton label={`Supprimer la règle ${STOCK_ARTICLE_TYPE_LABELS[r.type]}`} variant="ghost" onClick={() => setRules(rules.filter((_, j) => j !== i))}><Trash2 /></IconButton> : null}
            </li>
          ))}
        </ul>
      )}
      {editable ? (
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <Button variant="secondary" icon={<Plus />} disabled={free.length === 0} onClick={() => setRules([...rules, { type: free[0]!, coverRole: "front", coverStyle: "any" }])} data-testid="studio-rule-add">Nouvelle règle</Button>
          {suggestions.map((x) => <Button key={x.type} size="sm" variant="ghost" icon={<Plus />} onClick={() => setRules([...rules, x])}>{STOCK_ARTICLE_TYPE_LABELS[x.type]} : {STUDIO_COVER_STYLE_LABELS[x.coverStyle].toLowerCase()}</Button>)}
        </div>
      ) : null}
      {editable && dirty ? (
        <div className="sticky bottom-3 z-10 mt-5 flex justify-end gap-2 rounded-lg border border-border bg-surface/95 p-3 shadow-md">
          <Button variant="secondary" onClick={() => setRules(saved)}>Annuler</Button>
          <Button onClick={() => save.mutate(undefined)} loading={save.isPending}>Enregistrer</Button>
        </div>
      ) : null}
    </>
  );
}

/** Exemples de photos de couverture qui fonctionnent sur Vinted (retour d'Elias : « donner des exemples »). */
function CoverExamples() {
  const examples = [
    { title: "Pliée, de face", text: "Jeans, pulls, sweats : pliés proprement sur un fond uni et clair, la marque visible. Net, rapide à prendre, très lisible en petit." },
    { title: "Portée", text: "Robes, manteaux, ensembles : la coupe se voit tout de suite. Visage hors cadre, lumière du jour, fond simple." },
    { title: "Sur cintre", text: "Vestes, chemises, blazers : suspendus contre un mur clair, le vêtement tombe droit et paraît neuf." },
    { title: "À plat", text: "T-shirts, maillots, pièces graphiques : posés à plat vus du dessus, le motif ou le logo bien centré." },
    { title: "Détail", text: "Baskets et accessoires : de trois quarts, le logo ou le modèle en avant ; l'étiquette et l'usure viennent ensuite." },
  ];
  return (
    <Card className="mb-5" data-testid="cover-examples">
      <h2 className="text-md font-semibold text-text">Exemples de couvertures qui font cliquer</h2>
      <ul className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {examples.map((e) => <li key={e.title} className="rounded-md bg-surface-muted p-3 text-sm"><p className="font-semibold text-text">{e.title}</p><p className="mt-0.5 text-text-muted">{e.text}</p></li>)}
      </ul>
    </Card>
  );
}
