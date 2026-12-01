#!/usr/bin/env bash
# Installe la mise à jour automatique (une seule fois, sur la machine) : bash deploy/install-auto-update.sh
# Ensuite, chaque nouveauté poussée sur main est en ligne sur la machine en moins de 5 min (+ le temps du build).
# Désinstaller : sudo systemctl disable --now selio-update.timer
set -euo pipefail
REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# Le service tourne sous le propriétaire du dépôt (jamais root par défaut : git refuserait un dépôt d'un autre utilisateur).
USER_NAME="$(stat -c %U "$REPO")"
RUN_PATH="$(sudo -u "$USER_NAME" bash -lc 'echo $PATH' 2>/dev/null || echo "$PATH")"
SUDO=sudo; [[ $EUID -eq 0 ]] && SUDO=""
for f in selio-update.service selio-update.timer; do
  sed -e "s#__USER__#$USER_NAME#g" -e "s#__REPO__#$REPO#g" -e "s#__PATH__#$RUN_PATH#g" "$REPO/deploy/systemd/$f" | $SUDO tee "/etc/systemd/system/$f" >/dev/null
done
$SUDO systemctl daemon-reload
$SUDO systemctl enable --now selio-update.timer
echo "Mise à jour automatique installée. Première vérification maintenant :"
$SUDO systemctl start selio-update.service || true
$SUDO journalctl -u selio-update.service -n 20 --no-pager
