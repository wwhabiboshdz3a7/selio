import { useMemo } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { FilialeId, UserPreferences } from "@selio/contracts";
import { useToast } from "@selio/ui";
import { useCapabilities } from "../../lib/capabilities";
import { useClient, useData } from "../../lib/data/provider";
import { useAppMutation } from "../components/hooks";
import { filialeAccess, type FilialeAccess } from "./access";

/**
 * Offre de l'organisation (GET /api/org/plan, tout membre, sans donnée de paiement). Clé sous « subscription » :
 * un changement d'offre (Paramètres › Abonnement invalide « subscription ») rafraîchit aussi le hub.
 */
export function useOrgPlan() {
  const client = useClient();
  const { mode } = useData();
  return useQuery({ queryKey: ["subscription", "org-plan", mode], queryFn: () => client.getOrgPlan(), staleTime: 60_000, retry: 1 });
}

/**
 * Accès aux filiales pour l'offre en cours (spaces/access.ts). `access` reste null tant que l'offre n'est pas lue,
 * ou si elle ne peut pas l'être : rien n'est alors verrouillé (jamais de cadenas par erreur).
 */
export function useFilialeAccess(): { access: FilialeAccess | null; planLabel: string | null; trial: boolean; pending: boolean } {
  const plan = useOrgPlan();
  const caps = useCapabilities();
  const access = useMemo(() => (plan.data ? filialeAccess(plan.data.plan, plan.data.quotas, caps.data) : null), [plan.data, caps.data]);
  return { access, planLabel: plan.data?.planLabel ?? null, trial: plan.data?.trial ?? false, pending: plan.isPending };
}

const PREFERENCES_KEY = ["preferences"] as const;

/**
 * Filiales retirées du hub (« − »), rangées côté serveur par personne (/api/auth/preferences, champ `hubHidden`) :
 * le même hub sur téléphone et ordinateur. Retirer ne fait que masquer : l'accès n'est jamais retiré.
 */
export function useHubHidden() {
  const client = useClient();
  const qc = useQueryClient();
  const { toast } = useToast();
  const prefs = useQuery({ queryKey: PREFERENCES_KEY, queryFn: () => client.getPreferences(), staleTime: 60_000 });
  const hidden = prefs.data?.hubHidden ?? [];
  const save = useAppMutation(
    ({ next }: { next: FilialeId[]; message: string }) => client.updatePreferences({ hubHidden: next.length > 0 ? next : null }),
    {
      // Affichage immédiat ; la réponse du serveur fait foi ensuite (et rétablit en cas d'échec).
      onMutate: async ({ next }) => {
        await qc.cancelQueries({ queryKey: PREFERENCES_KEY });
        qc.setQueryData<UserPreferences>(PREFERENCES_KEY, (old) => ({ shortcuts: old?.shortcuts ?? null, hubHidden: next.length > 0 ? next : null }));
      },
      onSettled: () => qc.invalidateQueries({ queryKey: PREFERENCES_KEY }),
      onSuccess: (_d, { message }) => toast({ tone: "success", title: message }),
    },
  );
  return {
    hidden,
    loading: prefs.isPending,
    hide: (id: FilialeId, name: string) => save.mutate({ next: [...hidden.filter((h) => h !== id), id], message: `${name} retiré de votre hub` }),
    show: (id: FilialeId, name: string) => save.mutate({ next: hidden.filter((h) => h !== id), message: `${name} ajouté à votre hub` }),
    showAll: () => save.mutate({ next: [], message: "Toutes vos filiales sont réaffichées" }),
  };
}
