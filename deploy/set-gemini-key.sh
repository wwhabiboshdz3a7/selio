#!/usr/bin/env bash
# Branche les photos de Selio Studio sur Gemini (offre gratuite de Google AI Studio), le reste de l'IA restant sur Ollama.
# Usage, sur la machine de production, depuis le dossier du dépôt : bash deploy/set-gemini-key.sh
# La clé est demandée sans être affichée, testée auprès de Google, puis écrite dans deploy/.env (jamais dans Git).
# Retour en arrière : bash deploy/set-gemini-key.sh --off   (les photos repartent sur Ollama ; la clé est retirée).
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"
ENV_FILE=.env
[[ -f $ENV_FILE ]] || { echo "deploy/.env introuvable : lancez ce script depuis le dépôt Selio de la machine de production."; exit 1; }

# Remplace (ou ajoute) une ligne NOM=valeur sans jamais l'afficher.
set_var() {
  local name=$1 value=$2 tmp
  tmp=$(mktemp)
  grep -v "^${name}=" "$ENV_FILE" > "$tmp" || true
  printf '%s=%s\n' "$name" "$value" >> "$tmp"
  cat "$tmp" > "$ENV_FILE"
  rm -f "$tmp"
}

restart() {
  echo "Redémarrage de l'API et du worker…"
  docker compose -f docker-compose.prod.yml up -d api worker >/dev/null
  echo "C'est fait."
}

if [[ ${1:-} == "--off" ]]; then
  set_var AI_VISION_PROVIDER same
  set_var OPENAI_API_KEY ""
  restart
  echo "Les photos de Studio repassent sur Ollama (machine locale)."
  exit 0
fi

echo "Collez la clé Gemini (elle ne s'affiche pas), puis Entrée :"
read -rs KEY
echo
KEY=$(printf '%s' "$KEY" | tr -d '[:space:]')
if [[ ! $KEY =~ ^[A-Za-z0-9_-]{30,60}$ ]]; then
  echo "Ce n'est pas une clé Google AI Studio (elle commence en général par « AIza »). Rien n'a été modifié."
  exit 1
fi

echo "Vérification de la clé auprès de Google…"
code=$(curl -s -o /dev/null -w '%{http_code}' -H "x-goog-api-key: ${KEY}" "https://generativelanguage.googleapis.com/v1beta/models?pageSize=1" || echo 000)
if [[ $code != 200 ]]; then
  echo "Google refuse cette clé (code ${code}). Vérifiez-la dans Google AI Studio. Rien n'a été modifié."
  exit 1
fi

umask 077
cp "$ENV_FILE" "${ENV_FILE}.avant-gemini"
chmod 600 "${ENV_FILE}.avant-gemini" "$ENV_FILE"
set_var AI_VISION_PROVIDER openai
set_var OPENAI_API_KEY "$KEY"
set_var OPENAI_BASE_URL "https://generativelanguage.googleapis.com/v1beta/openai"
set_var OPENAI_VISION_MODEL "gemini-flash-latest"
unset KEY
restart
echo "Clé enregistrée. Les photos de Studio passent par Gemini, le reste de l'IA reste sur cette machine."
echo "Ancienne configuration : deploy/.env.avant-gemini (contient des secrets : à supprimer quand tout marche)."
