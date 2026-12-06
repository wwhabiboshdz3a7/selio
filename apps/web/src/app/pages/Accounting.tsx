import { useState } from "react";
import { Link } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { CalendarClock, Download, Info } from "lucide-react";
import { ACCOUNTING_DISCLAIMER, type AccountingBook } from "@selio/contracts";
import { can } from "@selio/domain";
import { Alert, Button, Card, Money, PageHeader, Select, StatStrip, Table, TableEmpty, TableWrap, Tabs, Td, Th, Tr, cn, formatNumber } from "@selio/ui";
import { useClient, useData, useRequiredSession } from "../../lib/data/provider";
import { downloadFile } from "../../lib/download";
import { MotionVideoButton } from "../../components/motion-video";
import { QueryBoundary } from "../components/common";
import { useAppMutation } from "../components/hooks";

const MONTHS = ["Janvier", "Février", "Mars", "Avril", "Mai", "Juin", "Juillet", "Août", "Septembre", "Octobre", "Novembre", "Décembre"];
const frDate = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;
type View = "recettes" | "achats" | "declarer";

/**
 * Comptabilité du revendeur (retour des concurrents, décembre 2026) : livre des recettes, registre des achats et
 * chiffre d'affaires encaissé par mois et par trimestre, à reporter dans la déclaration URSSAF d'une micro-entreprise.
 * Selio prépare les chiffres à partir des commandes et du stock ; il n'envoie rien.
 */
export default function Accounting() {
  const client = useClient();
  const session = useRequiredSession();
  const { mode } = useData();
  const thisYear = new Date().getFullYear();
  const [year, setYear] = useState(thisYear);
  const [view, setView] = useState<View>("recettes");
  const q = useQuery({ queryKey: ["accounting", year], queryFn: () => client.getAccountingBook(year) });
  const canExport = can(session.role, "analytics.export");
  const exportCsv = useAppMutation((kind: "recettes" | "achats") => client.exportAccountingCsv(year, kind), {
    success: "Export généré",
    onSuccess: (csv, kind) => downloadFile(`selio-${kind === "recettes" ? "livre-des-recettes" : "registre-des-achats"}-${year}.csv`, csv),
  });

  return (
    <>
      <PageHeader
        eyebrow="Piloter"
        title="Comptabilité"
        description="Votre livre des recettes et votre registre des achats, tenus tout seuls à partir de vos ventes et de votre stock, avec le chiffre d'affaires encaissé à déclarer, mois par mois et trimestre par trimestre."
        actions={<><MotionVideoButton id="comptabilite" /><Select aria-label="Année" value={String(year)} onChange={(e) => setYear(Number(e.target.value))}>{[thisYear, thisYear - 1, thisYear - 2].map((y) => <option key={y} value={y}>{y}</option>)}</Select></>}
      />
      <QueryBoundary query={q}>
        {(book) => (
          <div className="flex flex-col gap-6">
            <StatStrip
              className="grid-cols-2 lg:grid-cols-4"
              items={[
                { label: `Encaissé en ${year}`, value: <Money cents={book.totalReceiptsCents} />, sub: <>{formatNumber(book.receipts.length)} ligne(s) au livre des recettes</> },
                { label: "En attente d'encaissement", value: <Money cents={book.pending.amountCents} />, sub: <>{formatNumber(book.pending.count)} vente(s) pas encore terminée(s)</> },
                { label: `Achats en ${year}`, value: <Money cents={book.totalPurchasesCents} />, sub: <>{formatNumber(book.purchases.length)} article(s) au registre</> },
                { label: "Laissé de côté", value: formatNumber(book.excluded.personal + book.excluded.simulated), sub: <>vente(s) d'un compte Perso{mode === "demo" ? "" : " ou simulée(s)"}</> },
              ]}
            />
            <Alert tone="info" title="Comment Selio compte">
              Une vente est encaissée quand la commande est <strong>terminée</strong> (l'argent arrive alors dans votre porte-monnaie). Un remboursement après encaissement est une ligne négative. Les ventes de vos comptes <Link to="/app/accounts" className="font-medium text-accent hover:underline">Perso</Link> ne sont jamais comptées. {ACCOUNTING_DISCLAIMER}
            </Alert>
            {mode === "demo" ? <p className="-mt-3 text-xs text-text-muted">Démonstration : chiffres fictifs, ventes simulées comprises.</p> : null}
            <Tabs<View>
              ariaLabel="Documents"
              value={view}
              onChange={setView}
              items={[
                { value: "recettes", label: "Livre des recettes" },
                { value: "achats", label: "Registre des achats" },
                { value: "declarer", label: "À déclarer" },
              ]}
            />
            {view === "recettes" ? <Receipts book={book} canExport={canExport} onExport={() => exportCsv.mutate("recettes")} exporting={exportCsv.isPending} /> : null}
            {view === "achats" ? <Purchases book={book} canExport={canExport} onExport={() => exportCsv.mutate("achats")} exporting={exportCsv.isPending} /> : null}
            {view === "declarer" ? <ToDeclare book={book} /> : null}
          </div>
        )}
      </QueryBoundary>
    </>
  );
}

function ExportButton({ canExport, onExport, exporting, label }: { canExport: boolean; onExport: () => void; exporting: boolean; label: string }) {
  if (!canExport) return null;
  return <Button variant="secondary" icon={<Download />} onClick={onExport} loading={exporting}>{label}</Button>;
}

function Receipts({ book, canExport, onExport, exporting }: { book: AccountingBook; canExport: boolean; onExport: () => void; exporting: boolean }) {
  return (
    <section aria-labelledby="livre-recettes" data-testid="accounting-receipts" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 id="livre-recettes" className="text-md font-bold text-text">Livre des recettes {book.year}</h2>
          <p className="text-sm text-text-muted">Dans l'ordre des dates : date d'encaissement, référence, client, nature, montant et mode de règlement.</p>
        </div>
        <ExportButton canExport={canExport} onExport={onExport} exporting={exporting} label="Télécharger (CSV)" />
      </div>
      <TableWrap>
        <Table stack>
          <thead><tr><Th>Date</Th><Th>Référence</Th><Th>Client</Th><Th>Nature</Th><Th numeric>Montant</Th><Th className="hide-mobile">Règlement</Th></tr></thead>
          <tbody>
            {book.receipts.length === 0 ? <TableEmpty colSpan={6}>Aucune vente encaissée en {book.year}.</TableEmpty> : book.receipts.map((r, i) => (
              <Tr key={`${r.orderId}-${i}`}>
                <Td className="whitespace-nowrap">{frDate(r.date)}</Td>
                <Td className="num text-text-muted">{r.reference}</Td>
                <Td>{r.client}</Td>
                <Td>{r.nature}</Td>
                <Td numeric className={cn(r.amountCents < 0 && "text-danger")}><Money cents={r.amountCents} /></Td>
                <Td className="hide-mobile text-text-muted">{r.payment}{r.account !== "—" ? ` · ${r.account}` : ""}</Td>
              </Tr>
            ))}
          </tbody>
        </Table>
      </TableWrap>
    </section>
  );
}

function Purchases({ book, canExport, onExport, exporting }: { book: AccountingBook; canExport: boolean; onExport: () => void; exporting: boolean }) {
  return (
    <section aria-labelledby="registre-achats" data-testid="accounting-purchases" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 id="registre-achats" className="text-md font-bold text-text">Registre des achats {book.year}</h2>
          <p className="text-sm text-text-muted">Vos achats de marchandises, prix d'achat et frais compris, d'après votre stock.</p>
        </div>
        <ExportButton canExport={canExport} onExport={onExport} exporting={exporting} label="Télécharger (CSV)" />
      </div>
      {book.purchasesWithoutDate > 0 ? (
        <Alert tone="warning" title={`${formatNumber(book.purchasesWithoutDate)} achat(s) sans date d'achat`}>
          La date d'ajout au stock est utilisée à la place (marquée « à vérifier »). Renseignez la date d'achat dans la fiche de l'article pour un registre exact.
        </Alert>
      ) : null}
      <TableWrap>
        <Table stack>
          <thead><tr><Th>Date</Th><Th>Article</Th><Th className="hide-mobile">Origine</Th><Th numeric>Montant</Th></tr></thead>
          <tbody>
            {book.purchases.length === 0 ? <TableEmpty colSpan={4}>Aucun achat enregistré en {book.year} (prix d'achat à 0 ou non renseigné).</TableEmpty> : book.purchases.map((p) => (
              <Tr key={p.itemId}>
                <Td className="whitespace-nowrap">{frDate(p.date)}{p.dateEstimated ? <span className="ml-1.5 inline-flex items-center gap-1 text-xs text-warning"><CalendarClock className="size-3" aria-hidden />à vérifier</span> : null}</Td>
                <Td><Link to={`/app/items/${p.itemId}`} className="hover:underline">{p.article}</Link></Td>
                <Td className="hide-mobile text-text-muted">{p.origin}</Td>
                <Td numeric><Money cents={p.amountCents} /></Td>
              </Tr>
            ))}
          </tbody>
        </Table>
      </TableWrap>
    </section>
  );
}

function ToDeclare({ book }: { book: AccountingBook }) {
  return (
    <section aria-labelledby="a-declarer" data-testid="accounting-declare" className="flex flex-col gap-4">
      <div>
        <h2 id="a-declarer" className="text-md font-bold text-text">Chiffre d'affaires encaissé à déclarer</h2>
        <p className="text-sm text-text-muted">En micro-entreprise d'achat-revente, vous déclarez le chiffre d'affaires <strong>encaissé</strong>, chaque mois ou chaque trimestre selon votre choix, dans la catégorie « vente de marchandises ».</p>
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <h3 className="text-sm font-bold text-text">Par trimestre</h3>
          <dl className="mt-2 grid grid-cols-2 gap-2">
            {book.quarters.map((q) => (
              <div key={q.period} className="rounded-md bg-surface-muted px-3 py-2">
                <dt className="text-xs text-text-muted">{q.period}{q.period === 1 ? "er" : "e"} trimestre</dt>
                <dd className="figure text-lg font-semibold text-text"><Money cents={q.receiptsCents} /></dd>
              </div>
            ))}
          </dl>
        </Card>
        <Card>
          <h3 className="text-sm font-bold text-text">Par mois</h3>
          <div className="mt-2 grid grid-cols-[1fr_auto_auto] gap-x-4 text-sm" role="table" aria-label="Par mois">
            <div role="row" className="contents text-xs font-medium tracking-wide text-text-muted uppercase">
              <span role="columnheader" className="py-1.5">Mois</span><span role="columnheader" className="py-1.5 text-right">Encaissé</span><span role="columnheader" className="py-1.5 text-right">Achats</span>
            </div>
            {book.months.map((m) => (
              <div key={m.period} role="row" className="contents">
                <span role="cell" className="border-t border-border py-1.5 text-text">{MONTHS[m.period - 1]}</span>
                <span role="cell" className="num border-t border-border py-1.5 text-right font-medium text-text"><Money cents={m.receiptsCents} /></span>
                <span role="cell" className="num border-t border-border py-1.5 text-right text-text-muted"><Money cents={m.purchasesCents} /></span>
              </div>
            ))}
          </div>
        </Card>
      </div>
      <p className="flex items-start gap-2 text-xs text-text-muted"><Info className="mt-0.5 size-3.5 shrink-0" aria-hidden />Les ventes en attente d'encaissement ({formatNumber(book.pending.count)}) se déclarent le mois où l'argent arrive. Selio ne calcule ni cotisations ni impôts : c'est votre espace URSSAF qui le fait à partir de ce chiffre.</p>
    </section>
  );
}
