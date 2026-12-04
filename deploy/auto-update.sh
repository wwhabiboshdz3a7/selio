#!/usr/bin/env bash
# Mise à jour automatique de la machine Selio (D76) : lancé toutes les 5 min par selio-update.timer.
# Si la branche suivie (main par défaut) a avancé sur GitHub : récupère le code, reconstruit et redémarre les
# conteneurs (les migrations passent toutes seules par le service « migrate »), puis reconstruit l'extension
# (elle se recharge seule dans Chrome). Ne touche jamais aux fichiers non versionnés (.env, sauvegardes).
# Rien à faire si rien n'a changé. Usage manuel : deploy/auto-update.sh [--force]
set -euo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BRANCH="${SELIO_UPDATE_BRANCH:-main}"
COMPOSE=(docker compose -f "$REPO/deploy/docker-compose.prod.yml")
STATE_DIR="$REPO/.git/selio-update"
FORCE=0
[[ "${1:-}" == "--force" ]] && FORCE=1

log() { echo "[selio-update] $*"; }

mkdir -p "$STATE_DIR"
exec 9>"$STATE_DIR/lock"
flock -n 9 || { log "une mise à jour est déjà en cours"; exit 0; }

cd "$REPO"
git fetch --quiet origin "$BRANCH"
LOCAL="$(git rev-parse HEAD)"
REMOTE="$(git rev-parse "origin/$BRANCH")"
# Dernière version mise en ligne avec succès (à la première exécution : celle du dépôt).
DEPLOYED="$(cat "$STATE_DIR/deployed" 2>/dev/null || echo "$LOCAL")"

if [[ "$DEPLOYED" == "$REMOTE" && $FORCE -eq 0 ]]; then exit 0; fi
# Une version qui n'a pas pu être construite n'est pas retentée toutes les 5 min (une nouvelle version, si).
if [[ $FORCE -eq 0 && -f "$STATE_DIR/failed" && "$(cat "$STATE_DIR/failed")" == "$REMOTE" ]]; then exit 0; fi

if [[ "$(git rev-parse --abbrev-ref HEAD)" != "$BRANCH" ]]; then
  log "le dépôt n'est pas sur la branche $BRANCH : mise à jour ignorée"; exit 1
fi
if ! git diff --quiet || ! git diff --cached --quiet; then
  log "modifications locales dans le dépôt : mise à jour ignorée (git status pour les voir)"; exit 1
fi

CHANGED="$(git diff --name-only "$DEPLOYED" "$REMOTE" 2>/dev/null || echo "apps/extension/")"
[[ $FORCE -eq 1 ]] && CHANGED="apps/extension/"
if [[ "$LOCAL" != "$REMOTE" ]]; then
  git merge --ff-only --quiet "origin/$BRANCH" || { log "historique divergent : mise à jour ignorée"; exit 1; }
  log "code mis à jour : ${LOCAL:0:7} → ${REMOTE:0:7}"
fi

# Modèles d'IA versionnés (deploy/ai-models.env) : téléchargés dans Ollama AVANT le redémarrage ;
# un téléchargement raté arrête la mise à jour (l'ancien modèle et l'ancienne version continuent de servir).
if grep -qE '^deploy/ai-models\.env$' <<<"$CHANGED" || [[ $FORCE -eq 1 ]]; then
  OLLAMA_HOST_URL="${SELIO_OLLAMA_HOST_URL:-http://127.0.0.1:11434}"
  while IFS='=' read -r key val; do
    [[ "$key" =~ ^OLLAMA_[A-Z_]*MODEL$ && -n "$val" ]] || continue
    log "modèle d'IA : téléchargement de $val ($key)"
    if ! curl -fsS --max-time 3600 "$OLLAMA_HOST_URL/api/pull" -d "{\"model\":\"$val\",\"stream\":false}" >/dev/null; then
      echo "$REMOTE" > "$STATE_DIR/failed"
      log "ÉCHEC du téléchargement de $val : rien n'est changé"; exit 1
    fi
  done < <(grep -E '^[A-Z_]+=' "$REPO/deploy/ai-models.env" 2>/dev/null || true)
fi

# Interrupteurs versionnés (deploy/features.env) : vérifiés AVANT le redémarrage ; refusés, rien ne change.
FEATURES="$REPO/deploy/features.env"
FEATURE_KEYS="CLOUD_ENABLED CLOUD_CHROMIUM_PATH CLOUD_PROFILE_DIR CLOUD_HEAVY_ACTIONS CLOUD_PRO_OPTION CLOUD_MAX_BROWSERS CLOUD_ACTIVE_HOURS TRACK_LIVE_ENABLED TRACK_MAX_PAGES_PER_MINUTE TRACK_READ_INTERVAL_MINUTES TRACK_SELLER_ANALYSIS_ENABLED RADAR_AUTO_ENABLED RADAR_AUTO_ORG_IDS RADAR_REAL_PURCHASE"
if [[ -f "$FEATURES" ]]; then
  while IFS='=' read -r key _; do
    if [[ " $FEATURE_KEYS " != *" $key "* ]]; then
      echo "$REMOTE" > "$STATE_DIR/failed"
      log "deploy/features.env : clé non autorisée « $key » (jamais de secret dans ce fichier) : rien n'est changé"; exit 1
    fi
  done < <(grep -E '^[A-Za-z_][A-Za-z0-9_]*=' "$FEATURES" || true)
  # Valeur effective : la dernière lue dans .env, ai-models.env puis features.env (même ordre que docker compose).
  effective() { cat "$REPO/deploy/.env" "$REPO/deploy/ai-models.env" "$FEATURES" 2>/dev/null | grep -E "^$1=" | tail -1 | cut -d= -f2- | tr -d '[:space:]' || true; }
  if [[ "$(effective RADAR_AUTO_ENABLED)" == "true" && -z "$(effective RADAR_AUTO_ORG_IDS)" ]]; then
    echo "$REMOTE" > "$STATE_DIR/failed"
    log "RADAR_AUTO_ENABLED=true sans RADAR_AUTO_ORG_IDS : l'API refuserait de démarrer ; rien n'est changé"; exit 1
  fi
fi

# Serveur : construit d'abord ; en cas d'échec, les anciens conteneurs continuent de tourner.
if ! "${COMPOSE[@]}" up -d --build --remove-orphans; then
  echo "$REMOTE" > "$STATE_DIR/failed"
  log "ÉCHEC de la reconstruction : l'ancienne version continue de tourner"; exit 1
fi
rm -f "$STATE_DIR/failed"
echo "$REMOTE" > "$STATE_DIR/deployed"
log "serveur redémarré sur ${REMOTE:0:7}"

# Extension (installation non empaquetée depuis apps/extension/dist) : reconstruite si elle ou ses paquets ont changé.
if grep -qE '^(apps/extension/|packages/|pnpm-lock.yaml)' <<<"$CHANGED"; then
  if command -v pnpm >/dev/null 2>&1; then
    # Adresses de l'API et du site fixées au build, lues dans deploy/.env si elles y sont.
    for key in VITE_DEFAULT_API_BASE_URL VITE_SELIO_SITE_URL; do
      val="$(grep -E "^${key}=" "$REPO/deploy/.env" 2>/dev/null | tail -1 | cut -d= -f2- || true)"
      [[ -n "$val" ]] && export "$key=$val"
    done
    if pnpm install --frozen-lockfile --silent && pnpm --filter @selio/extension build >/dev/null; then
      log "extension reconstruite (Chrome la recharge tout seul dans les 5 min)"
    else
      log "ÉCHEC de la reconstruction de l'extension"
    fi
  else
    log "pnpm absent : extension non reconstruite"
  fi
fi
