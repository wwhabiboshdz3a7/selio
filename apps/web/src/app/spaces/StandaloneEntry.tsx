import { Navigate, useLocation, useParams } from "react-router";
import { HUB_PATH, spaceById, spaceBySlug, standaloneTarget, writeStandalone } from "./spaces";

/**
 * /filiale/<nom>[/<page>] : ouvre une filiale seule dans cet onglet (écran à elle : son nom, son menu, le retour
 * au hub et le compte, sans le sélecteur d'espace ni les liens vers les autres filiales), puis mène à son adresse
 * habituelle, paramètres compris (/filiale/track/filtres?x=1 → /track/filtres?x=1). Les liens profonds existants
 * restent donc les mêmes ; seul l'écran change, pour cet onglet. Nom inconnu : le hub.
 */
export function StandaloneEntry() {
  const { slug, "*": rest } = useParams();
  const { search, hash } = useLocation();
  const space = spaceBySlug(slug);
  if (!space) return <Navigate to={HUB_PATH} replace />;
  // Écrit pendant le rendu (idempotent) : l'écran de destination doit le lire dès son premier rendu.
  writeStandalone(space.id);
  return <Navigate to={`${standaloneTarget(space, rest)}${search}${hash}`} replace />;
}

/** /manager[/<page>] : adresse au nom de Selio Manager (l'application historique vit sous /app). */
export function ManagerAlias() {
  const { "*": rest } = useParams();
  const { search, hash } = useLocation();
  return <Navigate to={`${standaloneTarget(spaceById("selio"), rest)}${search}${hash}`} replace />;
}
