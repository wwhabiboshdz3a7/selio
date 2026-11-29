import { PACING_LOOKBACK_DAYS } from "@selio/contracts";
import { repos, type Tx } from "@selio/db";
import { PACING_DEFAULT, pacingCalibration, type PacingState } from "@selio/domain";

/**
 * Rythme ajusté automatiquement par compte Vinted (D66) : relit les signaux de Vinted enregistrés au moment
 * des pauses (`pacing_signals`, migration 0027) et calcule le facteur par la fonction pure
 * `pacingCalibration` (@selio/domain). Utilisé par le planificateur Cloud, l'automatisation par l'extension
 * et les limites de messages ; affiché dans l'espace Cloud et la négociation.
 */

/** Vue d'un compte au rythme ajusté (écrans). */
export interface AccountPacingView {
  connectionId: string;
  label: string;
  factor: number;
  until: string;
  lastSignalAt: string | null;
}

const lookbackStart = (now: Date) => new Date(now.getTime() - PACING_LOOKBACK_DAYS * 86_400_000).toISOString();

/** Rythme de chaque compte Vinted de l'organisation qui a eu au moins un signal (les autres : ×1). */
export async function pacingByConnectionTx(tx: Tx, now: Date): Promise<Map<string, PacingState>> {
  const byConnection = new Map<string, string[]>();
  for (const s of await repos.pacingSignals.since(tx, lookbackStart(now))) byConnection.set(s.connectionId, [...(byConnection.get(s.connectionId) ?? []), s.signaledAt]);
  return new Map([...byConnection].map(([connectionId, signals]) => [connectionId, pacingCalibration(signals, now)]));
}

/** Rythme d'un compte Vinted (×1 sans signal ; null/undefined : aucun compte, rythme par défaut). */
export async function pacingForConnectionTx(tx: Tx, connectionId: string | null | undefined, now: Date): Promise<PacingState> {
  if (!connectionId) return PACING_DEFAULT;
  return pacingCalibration((await repos.pacingSignals.since(tx, lookbackStart(now), connectionId)).map((s) => s.signaledAt), now);
}

/** Comptes au rythme ajusté en ce moment, avec leur libellé (écrans). */
export async function adjustedAccountsTx(tx: Tx, now: Date): Promise<AccountPacingView[]> {
  const pacing = await pacingByConnectionTx(tx, now);
  if (![...pacing.values()].some((p) => p.adjusted)) return [];
  const labels = new Map((await repos.connections.list(tx)).map((c) => [c.id, c.label]));
  return [...pacing]
    .filter(([, p]) => p.adjusted && p.until)
    .map(([connectionId, p]) => ({ connectionId, label: labels.get(connectionId) ?? "Compte Vinted", factor: p.factor, until: p.until!, lastSignalAt: p.lastSignalAt }));
}
