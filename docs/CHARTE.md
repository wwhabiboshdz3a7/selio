# Charte visuelle v3.1 — « lisible » (décembre 2026)

Les utilisateurs de Selio sont souvent débutants et souvent sur téléphone. La charte v3.1 vise une seule chose : **qu'on comprenne d'un coup d'œil**.

## Règles

1. **Plus grand.** Toutes les tailles de texte gagnent 1 px (texte courant 15 px, petits textes 13–14 px, chiffres clés 34–52 px).
2. **Gras pour ce qui compte.** Chiffres clés, verdicts et décisions en 700 (`font-bold` ou l'utilitaire `figure`). Les titres restent en 600.
3. **Cartes encre ou contrastées.** Les chiffres clés et les décisions vont sur une carte noire (`card-strong`) ou à fond franc (carte décision). Le reste garde la carte blanche à filet.
4. **Fin du gris sur blanc.** Texte secondaire `--text-muted` en gris 600 (≥ 7:1 sur blanc), texte discret `--text-subtle` en gris 500 (≥ 4,5:1). Vérifié par `packages/ui/src/lib/contrast.test.ts`.
5. **Retour à la validation.** Un « tink » (son synthétisé, aucun fichier) et une micro-vibration sur téléphone quand on bascule un interrupteur ou qu'on valide. Coupable dans Paramètres › Apparence.
6. **Jamais de fonction cassée visible.** Une fonction qui ne marche pas est retirée ou marquée « Bientôt disponible » (`SoonBadge`, `ComingSoon`).
7. **Champs facultatifs écrits en clair** : `<Field optional>` ajoute « (facultatif) » au libellé.

## Tokens ajoutés (`packages/ui/src/styles/tokens.css`)

| Token | Rôle |
|---|---|
| `--surface-strong`, `--surface-strong-2` | Fond des cartes encre (classes `bg-surface-strong`, utilitaire `card-strong`) |
| `--on-strong`, `--on-strong-muted`, `--border-on-strong` | Texte et filet sur carte encre |
| `--strong-success`, `--strong-warning`, `--strong-danger`, `--strong-accent` | Couleurs lisibles sur carte encre |
| `--decision-go`, `--decision-wait`, `--decision-stop` | Fonds des cartes décision (texte blanc ≥ 4,5:1) |
| `--weight-bold` (700), `font-extrabold` (800) | Chiffres et décisions |

## Composants (`@selio/ui`, fichier `components/Charte.tsx`)

```tsx
import { StatCard, DecisionCard, Switch, SoonBadge, ComingSoon, tink, feedback } from "@selio/ui";

<StatCard label="Ventes du mois" value="1 240 €" delta="+12 % sur 30 jours" trend="up" hint="Ce que vous avez encaissé." />
<StatCard tone="light" label="Articles en ligne" value="86" />

<DecisionCard verdict="go" title="Prix dans la fourchette : publiez" reason="Le marché est entre 24 € et 31 €." figure="28 €" />
<DecisionCard verdict="stop" title="Prix trop haut" reason="Les articles comparables partent entre 18 € et 23 €." actions={<Button>Prendre 22 €</Button>} />

<Switch label="Remettre en ligne les articles vendus ?" checked={on} onChange={setOn} />

<SoonBadge />                         // badge seul
<ComingSoon title="Synchronisation eBay" description="Bientôt : vos annonces sur eBay en un clic." />

tink();                               // retour de validation à la main (dans un geste de l'utilisateur)
feedback("success");                  // accord montant (publication réussie)
feedback("error");                    // note grave (refus)
```

- `Toggle` garde son API : il utilise désormais le même rail que `Switch` (plus grand, vert quand activé, tink).
- `StatCard` : `tone="strong"` (défaut, carte noire), `"light"`, `"accent"` (améthyste).
- `DecisionCard` : `verdict` `go` / `wait` / `stop` / `info`.
